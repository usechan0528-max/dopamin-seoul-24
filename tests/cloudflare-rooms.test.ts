import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, it, vi } from "vitest";
import type { Env } from "../worker/env";
import { roomRoutes } from "../worker/rooms";

vi.mock("../worker/realtime", () => ({ notifyRoom: vi.fn() }));

// SQLite implements the same statements as D1. Execute batches in one transaction.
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

it.each([undefined, "course-snapshot"])("publishes only the selected meal from snapshot %s; serializes approval, retries and revocation", async (snapshotId) => {
  const sql = new DatabaseSync(":memory:");
  try {
    sql.exec(
      "CREATE TABLE private_plans(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL,state TEXT NOT NULL)",
    );
    sql.exec(readFileSync("worker/migrations/0002_rooms.sql", "utf8"));
    const owner = crypto.randomUUID(),
      guest = crypto.randomUUID(),
      other = crypto.randomUUID();
    const env = { DB: testDb(sql) } as unknown as Env;
    const call = async (user: string, path: string, body?: unknown) => {
      const req = new Request(
        "https://unit.test/api/" + path,
        body === undefined
          ? {}
          : {
              method: "POST",
              body: JSON.stringify(body),
              headers: { "content-type": "application/json" },
            },
      );
      const response = await roomRoutes(req, env, user);
      if (!response) throw new Error("Missing route");
      return { status: response.status, value: await response.json() };
    };
    const plan = crypto.randomUUID();
    const meal = {
      id: "meal",
      kind: "meal",
      to: "meal-1",
      startAt: "2026-01-01T20:00:00+09:00",
      endAt: "2026-01-01T21:00:00+09:00",
      costWon: 1000,
      secret: "private",
    };
    sql.prepare("INSERT INTO private_plans VALUES(?,?,?)").run(
      plan,
      owner,
      JSON.stringify({
        snapshotId,
        selected: { segments: [meal, { id: "walk", kind: "walk" }] },
      }),
    );
    const publish = {
      planId: plan,
      segmentId: "meal",
      language: "ko",
      deadline: new Date(Date.now() + 60000).toISOString(),
      requestId: crypto.randomUUID(),
    };
    expect((await call(other, "listings", publish)).status).toBe(403);
    const published = await call(owner, "listings", publish);
    expect(published.status).toBe(200);
    const listingId = published.value.id;
    expect(
      (
        await call(owner, "listings", {
          ...publish,
          requestId: crypto.randomUUID(),
        })
      ).value.id,
    ).toBe(listingId);
    const open = (await call(guest, "listings")).value[0];
    const publicSegment = {
      id: "meal",
      kind: "meal",
      placeId: meal.to,
      startAt: meal.startAt,
      endAt: meal.endAt,
      costWon: 1000,
    };
    expect(open.segment).toEqual(publicSegment);
    const storedSegment = sql.prepare("SELECT shared_segment FROM companion_listings WHERE id=?").get(listingId) as {shared_segment: string};
    expect(JSON.parse(storedSegment.shared_segment)).toEqual({
      ...publicSegment,
      ...(snapshotId ? { snapshotId } : {}),
    });
    const apply = "listings/" + listingId + "/applications";
    expect((await call(owner, apply, {})).status).toBe(403);
    const approved = (await call(guest, apply, {})).value.id;
    const rejected = (await call(other, apply, {})).value.id;
    const accept = "applications/" + approved + "/approval";
    expect((await call(other, accept, {})).status).toBe(403);
    const room = (await call(owner, accept, {})).value.roomId;
    expect((await call(owner, accept, {})).value.roomId).toBe(room);
    expect(
      (await call(owner, "applications/" + rejected + "/approval", {})).status,
    ).toBe(409);
    const messages = "rooms/" + room + "/messages";
    expect((await call(guest, messages)).value.room.shared_segment).toEqual(JSON.parse(storedSegment.shared_segment));
    expect((await call(other, messages)).status).toBe(403);
    const draft = {
      requestId: crypto.randomUUID(),
      original: "hello",
      language: "en",
    };
    const sent = (await call(guest, messages, draft)).value;
    expect(sent.seq).toBe(1);
    expect((await call(guest, messages, draft)).value.id).toBe(sent.id);
    expect(
      (
        await call(owner, messages, {
          ...draft,
          requestId: crypto.randomUUID(),
        })
      ).value.seq,
    ).toBe(2);
    expect(
      (await call(owner, messages + "?after=1")).value.messages,
    ).toHaveLength(1);
    expect(
      (
        await call(owner, messages + "/" + sent.id + "/translation", {
          locale: "en",
        })
      ).value.text,
    ).toBe("hello");
    expect((await call(other, "rooms/" + room + "/block", {})).status).toBe(
      403,
    );
    expect((await call(guest, "rooms/" + room + "/block", {})).status).toBe(
      200,
    );
    expect((await call(owner, messages)).status).toBe(403);
    expect((await call(guest, messages, draft)).status).toBe(403);
    expect((await call(guest, "listings")).value).toEqual([]);
  } finally {
    sql.close();
  }
});
