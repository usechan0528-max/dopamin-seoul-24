import type { D1Database } from "@cloudflare/workers-types";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import { readFile } from "node:fs/promises";
import { openAnonymousSession, sessionUser } from "../worker/session";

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
it("restores an anonymous identity with a private cookie and isolates a second device", async () => {
  const start = () =>
    new Request("https://nightmate.example/api/session", { method: "POST" });
  const first = await openAnonymousSession(start(), db);
  const cookie = first.headers.get("set-cookie")!;
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Secure");
  const request = new Request(start(), {
    headers: { Cookie: cookie.split(";")[0] },
  });
  const id = await sessionUser(request, db);
  expect(id).toBeTruthy();
  expect(await (await openAnonymousSession(request, db)).json()).toEqual({
    id,
  });
  expect((await (await openAnonymousSession(start(), db)).json()).id).not.toBe(
    id,
  );
  expect(await sessionUser(start(), db)).toBeNull();
});

it.each(["http", "https"])("TC-SES-01/02/03/10: %s cookie issuance and restoration", async (protocol) => {
  const url = protocol + "://nightmate.example/api/session";
  const first = await openAnonymousSession(new Request(url, { method: "POST" }), db);
  expect(first.status).toBe(200);
  const { id } = await first.json();
  expect(id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  const cookie = first.headers.get("Set-Cookie")!;
  const [session, ...attributes] = cookie.split("; ");
  expect(session).toMatch(/^nm_session=[0-9a-f]{64}$/);
  expect(attributes).toEqual([
    "Path=/api", "HttpOnly", "SameSite=Lax", "Max-Age=31536000",
    ...(protocol === "https" ? ["Secure"] : []),
  ]);
  const count = () => db.prepare("SELECT COUNT(*) AS n FROM sessions").first<number>("n");
  const before = await count();
  const restored = await openAnonymousSession(new Request(url, {
    method: "POST", headers: { Cookie: "other=1; " + session + "; x=2" },
  }), db);
  expect(await restored.json()).toEqual({ id });
  expect(restored.headers.has("Set-Cookie")).toBe(false);
  expect(await count()).toBe(before);
});
