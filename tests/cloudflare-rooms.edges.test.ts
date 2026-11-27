// Listing and chat edges from docs/TC_SPEC.md sections 8 and 9.
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../worker/env";
import { roomRoutes } from "../worker/rooms";

vi.mock("../worker/realtime", () => ({ notifyRoom: vi.fn() }));

// node:sqlite runs the same statements as D1; a batch is one transaction.
function testDb(sql: DatabaseSync) {
  function prepare(query: string, values: SQLInputValue[] = []) {
    const statement = sql.prepare(query);
    const rows = () => statement.all(...values);
    return {
      bind: (...args: SQLInputValue[]) => prepare(query, args),
      first: () => rows()[0] ?? null,
      all: () => ({ results: rows() }),
      rows,
    };
  }
  return {
    prepare,
    batch: (stmts: ReturnType<typeof prepare>[]) => {
      sql.exec("BEGIN");
      try {
        const result = stmts.map((stmt) => ({ results: stmt.rows() }));
        sql.exec("COMMIT");
        return result;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

let sql: DatabaseSync;
let call: (
  user: string,
  path: string,
  body?: unknown,
) => Promise<{ status: number; value: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
const owner = crypto.randomUUID(),
  guest = crypto.randomUUID(),
  latecomer = crypto.randomUUID();
const meal = {
  id: "meal",
  kind: "meal",
  to: "meal-1",
  startAt: "2026-01-01T20:00:00+09:00",
  endAt: "2026-01-01T21:00:00+09:00",
  costWon: 1000,
};

function savePlan(user: string, state: unknown) {
  const id = crypto.randomUUID();
  sql
    .prepare("INSERT INTO private_plans VALUES(?,?,?)")
    .run(id, user, JSON.stringify(state));
  return id;
}
const selected = (user: string) =>
  savePlan(user, {
    snapshotId: "boundary",
    selected: { segments: [meal, { id: "walk", kind: "walk" }] },
  });
const publish = (user: string, planId: string, segmentId = "meal") =>
  call(user, "listings", {
    planId,
    segmentId,
    language: "ko",
    deadline: new Date(Date.now() + 600000).toISOString(),
    requestId: crypto.randomUUID(),
  });

async function openRoom() {
  const listing = (await publish(owner, selected(owner))).value.id;
  const application = (
    await call(guest, "listings/" + listing + "/applications", {})
  ).value.id;
  const room = (
    await call(owner, "applications/" + application + "/approval", {})
  ).value.roomId;
  return { listing, room, messages: "rooms/" + room + "/messages" };
}

beforeEach(() => {
  sql = new DatabaseSync(":memory:");
  sql.exec(
    "CREATE TABLE private_plans(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,state TEXT NOT NULL)",
  );
  sql.exec(readFileSync("worker/migrations/0002_rooms.sql", "utf8"));
  const env = { DB: testDb(sql) } as unknown as Env;
  call = async (user, path, body) => {
    const response = await roomRoutes(
      new Request(
        "https://unit.test/api/" + path,
        body === undefined
          ? {}
          : { method: "POST", body: JSON.stringify(body) },
      ),
      env,
      user,
    );
    if (!response) throw new Error("Missing route " + path);
    return { status: response.status, value: await response.json() };
  };
});
afterEach(() => {
  sql.close();
  vi.unstubAllEnvs();
});

describe("listings", () => {
  it("TC-LST-03: only a selected meal segment of your own plan can be published", async () => {
    const unselected = savePlan(owner, { snapshotId: "boundary", selected: null });
    expect((await publish(owner, unselected)).status).toBe(403);
    expect((await publish(owner, selected(owner), "walk")).status).toBe(403);
    expect((await publish(guest, selected(owner))).status).toBe(403);
  });

  it("TC-LST-04: a deadline in the past closes the listing", async () => {
    const response = await call(owner, "listings", {
      planId: selected(owner),
      segmentId: "meal",
      language: "ko",
      deadline: new Date(Date.now() - 1000).toISOString(),
      requestId: crypto.randomUUID(),
    });
    expect(response.status).toBe(409);
  });

  it("TC-LST-10: applicant IDs are visible only to the listing owner", async () => {
    const listing = (await publish(owner, selected(owner))).value.id;
    await call(guest, "listings/" + listing + "/applications", {});
    const asOwner = (await call(owner, "listings")).value[0];
    const asGuest = (await call(guest, "listings")).value[0];
    expect(asOwner.applications).toHaveLength(1);
    expect(asGuest.applications).toEqual([]);
    expect(asGuest).not.toHaveProperty("source_plan_id");
    expect(asGuest).not.toHaveProperty("owner_id");
  });

  it("TC-LST-13/14: a repeat application is idempotent; a matched listing refuses newcomers", async () => {
    const { listing } = await openRoom();
    const apply = "listings/" + listing + "/applications";
    expect((await call(latecomer, apply, {})).status).toBe(409);
    expect((await call(latecomer, "listings")).value).toEqual([]);
    const again = await call(guest, apply, {});
    expect(again.status).toBe(200);
    expect(
      sql
        .prepare("SELECT count(*) AS n FROM companion_applications")
        .get(),
    ).toEqual({ n: 1 });
  });

  it("TC-LST-21: after a block the owner's new listings are hidden and closed to the blocked user", async () => {
    const { room } = await openRoom();
    expect((await call(guest, "rooms/" + room + "/block", {})).status).toBe(200);
    const next = (await publish(owner, selected(owner))).value.id;
    expect((await call(guest, "listings")).value).toEqual([]);
    expect(
      (await call(guest, "listings/" + next + "/applications", {})).status,
    ).toBe(403);
    expect(
      (await call(latecomer, "listings")).value.map((l: { id: string }) => l.id),
    ).toEqual([next]);
  });
});

describe("chat", () => {
  const draft = (original: string) => ({
    requestId: crypto.randomUUID(),
    original,
    language: "en",
  });

  it("TC-CHT-02: a third session cannot read, send or translate", async () => {
    const { messages } = await openRoom();
    const sent = (await call(guest, messages, draft("hello"))).value;
    expect((await call(latecomer, messages)).status).toBe(403);
    expect((await call(latecomer, messages, draft("hi"))).status).toBe(403);
    expect(
      (
        await call(latecomer, messages + "/" + sent.id + "/translation", {
          locale: "ko",
        })
      ).status,
    ).toBe(403);
  });

  it("TC-CHT-03: original length 2000 is accepted, 2001 and blank are not; edges are trimmed", async () => {
    const { messages } = await openRoom();
    expect((await call(guest, messages, draft("x".repeat(2000)))).status).toBe(200);
    expect((await call(guest, messages, draft("x".repeat(2001)))).status).toBe(400);
    expect((await call(guest, messages, draft("   "))).status).toBe(400);
    expect((await call(guest, messages, draft("  hi  "))).value.original).toBe(
      "hi",
    );
  });

  it("TC-CHT-05: interleaved senders get gap-free sequence numbers", async () => {
    const { messages } = await openRoom();
    const seqs = [];
    for (const user of [guest, owner, guest, owner])
      seqs.push((await call(user, messages, draft("m"))).value.seq);
    expect(seqs).toEqual([1, 2, 3, 4]);
  });

  it.each(["-1", "abc", "1.5"])(
    "TC-CHT-06: cursor after=%s is rejected",
    async (after) => {
      const { messages } = await openRoom();
      expect((await call(owner, messages + "?after=" + after)).status).toBe(400);
    },
  );

  it("TC-CHT-12: a failed translation keeps the original and returns null", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const { messages } = await openRoom();
    const sent = (await call(guest, messages, draft("see you soon"))).value;
    const result = await call(owner, messages + "/" + sent.id + "/translation", {
      locale: "ko",
    });
    expect(result).toEqual({ status: 200, value: { text: null } });
    expect(
      (await call(owner, messages)).value.messages[0].translations,
    ).toEqual({});
  });

  it("TC-CHT-14/16: leaving closes the room for both, but the leaver can still report", async () => {
    const { room, messages } = await openRoom();
    expect((await call(owner, "rooms/" + room + "/leave", {})).status).toBe(200);
    expect((await call(owner, messages)).status).toBe(403);
    expect((await call(guest, messages)).status).toBe(403);
    expect((await call(guest, messages, draft("still there?"))).status).toBe(403);
    expect(
      (await call(owner, "rooms/" + room + "/report", { reason: "spam" })).status,
    ).toBe(200);
    expect(
      (await call(latecomer, "rooms/" + room + "/report", { reason: "x" })).status,
    ).toBe(403);
  });
});
