// Access edges from docs/TC_SPEC.md section 1.
import type { D1Database } from "@cloudflare/workers-types";
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/env";
import { openAnonymousSession, sessionUser } from "../worker/session";

describe("request gate before any route", () => {
  function gate(userId: string | null = null) {
    const prepare = vi.fn(() => ({
      bind: () => ({ first: async () => userId }),
    }));
    const env = { DB: { prepare } } as unknown as Env;
    const call = (path: string, init: RequestInit = {}) =>
      worker.fetch(new Request("https://api.test" + path, init), env);
    return { prepare, call };
  }

  it("TC-SES-11: a cross-site write is refused before the session is read", async () => {
    const { prepare, call } = gate("user-1");
    for (const method of ["POST", "PUT"]) {
      const response = await call("/api/plans", {
        method,
        headers: { "Sec-Fetch-Site": "cross-site", Cookie: "nm_session=" + "a".repeat(64) },
        body: "{}",
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ code: "forbidden" });
    }
    expect(prepare).not.toHaveBeenCalled();
  });

  it("TC-SES-06: a request without a cookie is 401 and private", async () => {
    const response = await gate().call("/api/plans/" + crypto.randomUUID());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: "authentication_required" });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it.each([
    ["63 characters", "a".repeat(63)],
    ["65 characters", "a".repeat(65)],
    ["upper-case hex", "A".repeat(64)],
    ["non-hex", "g".repeat(64)],
  ])(
    "TC-SES-07: a malformed cookie (%s) never reaches the database",
    async (_label, value) => {
      const { prepare, call } = gate("user-1");
      const response = await call("/api/plans/" + crypto.randomUUID(), {
        headers: { Cookie: "nm_session=" + value },
      });
      expect(response.status).toBe(401);
      expect(prepare).not.toHaveBeenCalled();
    },
  );

  it("TC-SES-09: a well-formed but unknown token is 401", async () => {
    const response = await gate(null).call("/api/plans/" + crypto.randomUUID(), {
      headers: { Cookie: "nm_session=" + "b".repeat(64) },
    });
    expect(response.status).toBe(401);
  });

  it("TC-SES-15: a route failure becomes 503 without leaking the error", async () => {
    const env = {
      DB: {
        prepare: () => ({
          bind: () => ({ first: async () => "user-1" }),
          first: async () => "user-1",
        }),
      },
    } as unknown as Env;
    const response = await worker.fetch(
      new Request("https://api.test/api/listings", {
        headers: { Cookie: "nm_session=" + "c".repeat(64) },
      }),
      env,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: "service_unavailable" });
  });
});

describe("session expiry in D1", () => {
  let mf: Miniflare;
  let db: D1Database;
  beforeAll(async () => {
    mf = new Miniflare({
      modules: true,
      script: "export default {}",
      d1Databases: ["DB"],
    });
    db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await db
      .prepare(await readFile("worker/migrations/0000_sessions.sql", "utf8"))
      .run();
  });
  afterAll(async () => {
    await mf?.dispose();
  });

  async function hash(token: string) {
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    );
    return Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  async function sessionExpiring(offsetSeconds: number) {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    await db
      .prepare(
        "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,unixepoch()+?)",
      )
      .bind(await hash(token), crypto.randomUUID(), offsetSeconds)
      .run();
    return sessionUser(
      new Request("https://api.test/api/plans", {
        headers: { Cookie: "nm_session=" + token },
      }),
      db,
    );
  }

  it("TC-SES-08: a session is valid until its expiry second, not at or after it", async () => {
    expect(await sessionExpiring(60)).toEqual(expect.any(String));
    expect(await sessionExpiring(0)).toBeNull();
    expect(await sessionExpiring(-1)).toBeNull();
  });

  it("TC-SEC-03: persists the digest of the issued cookie in D1", async () => {
    const response = await openAnonymousSession(new Request("https://api.test/api/session", { method: "POST" }), db);
    const token = /^nm_session=([a-f0-9]{64});/.exec(response.headers.get("Set-Cookie")!)![1];
    const { id } = await response.json();
    const stored = await db.prepare("SELECT token_hash FROM sessions WHERE user_id=?").bind(id).first<string>("token_hash");
    expect(stored).toBe(await hash(token));
    expect(stored).not.toBe(token);
  });
});
