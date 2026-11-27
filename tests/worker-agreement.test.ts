import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { afterEach, expect, it, vi } from "vitest";
import { agreementRoutes } from "../worker/agreement";
import type { Env } from "../worker/env";

vi.mock("../worker/realtime", () => ({ notifyRoom: vi.fn() }));
let worker: Miniflare | undefined;
afterEach(async () => {
  await worker?.dispose();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function fixture() {
  worker = new Miniflare({
    modules: true,
    script: "export default {}",
    compatibilityDate: "2025-12-01",
    d1Databases: ["DB"],
  });
  const db = await worker.getD1Database("DB");
  // The rooms migration owns membership filtering; isolate the agreement contract here.
  await db.exec(`CREATE TABLE rooms(id TEXT PRIMARY KEY,shared_segment TEXT,shared_version INTEGER DEFAULT 1,last_seq INTEGER DEFAULT 0,closed_at TEXT);
CREATE TABLE room_members(room_id TEXT,user_id TEXT,left_at TEXT,PRIMARY KEY(room_id,user_id));
CREATE VIEW active_room_members AS SELECT m.room_id,m.user_id FROM room_members m JOIN rooms r ON r.id=m.room_id WHERE m.left_at IS NULL AND r.closed_at IS NULL;
CREATE TABLE room_messages(room_id TEXT,seq INTEGER,id TEXT PRIMARY KEY,sender_id TEXT,language TEXT,original TEXT);`);
  const migration = await readFile(
    "worker/migrations/0003_agreements.sql",
    "utf8",
  );
  for (const statement of migration.trim().split(/\r?\n\s*\r?\n/))
    await db.prepare(statement).run();
  const [room, a, b, outsider] = Array.from({ length: 4 }, () => randomUUID());
  const segment = {
    id: "dinner",
    kind: "meal",
    placeId: "meal",
    startAt: "2026-11-27T20:30:00+09:00",
    endAt: "2026-11-27T21:00:00+09:00",
    costWon: 12000,
  };
  await db
    .prepare("INSERT INTO rooms(id,shared_segment) VALUES (?,?)")
    .bind(room, JSON.stringify(segment))
    .run();
  await db
    .prepare("INSERT INTO room_members(room_id,user_id) VALUES (?,?),(?,?)")
    .bind(room, a, room, b)
    .run();
  const env = { DB: db } as unknown as Env;
  async function call(
    user: string,
    path: string,
    method = "GET",
    body?: object,
  ) {
    const req = new Request(
      "http://example.org/api/rooms/" + room + "/" + path,
      { method, body: body && JSON.stringify(body) },
    );
    const response = await agreementRoutes(req, env, user);
    if (!response) throw Error("No matching route");
    return { status: response.status, state: await response.json() };
  }
  let seq = 0;
  async function message(text: string) {
    seq++;
    await db.batch([
      db
        .prepare("INSERT INTO room_messages VALUES(?,?,?,?,?,?)")
        .bind(room, seq, randomUUID(), a, "en", text),
      db.prepare("UPDATE rooms SET last_seq=? WHERE id=?").bind(seq, room),
    ]);
  }
  const toggle = (u: string, enabled: boolean) =>
    call(u, "assistance", "PUT", { enabled });
  const accept = (u: string, version: number) =>
    call(u, `proposals/${version}/acceptances`, "POST");
  const process = () => call(a, "proposals", "POST");
  return { a, b, outsider, room, db, call, toggle, accept, process, message };
}

it("gates D1 proposal jobs on consent and serializes votes, retries and stale versions", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const f = await fixture();
  expect((await f.toggle(f.outsider, true)).status).toBe(403);
  expect((await f.call(f.a, "assistance")).state).toMatchObject({
    enabled: false,
    both: false,
    proposal: null,
    agreement: null,
  });
  await f.toggle(f.a, true);
  await f.message("19:00");
  expect((await f.process()).state.proposal).toBeNull();
  await f.toggle(f.b, true);
  await f.message("20:45");
  const first = (await f.process()).state;
  expect(first.proposal.version).toBe(1);
  expect(first.proposal.card.evidence).toHaveLength(1);
  expect((await f.accept(f.a, 1)).state.agreement).toBeNull();
  await f.message("21:00");
  expect((await f.accept(f.b, 1)).status).toBe(409);
  expect((await f.process()).state.proposal.version).toBe(2);
  expect((await f.accept(f.a, 1)).status).toBe(409);
  await Promise.all([f.accept(f.a, 2), f.accept(f.b, 2), f.accept(f.b, 2)]);
  const confirmed = (await f.call(f.b, "assistance")).state;
  expect(confirmed.proposal.votes).toBe(2);
  expect(confirmed.agreement.version).toBe(2);
  expect((await f.call(f.b, "proposals/2/rejections", "POST")).status).toBe(
    409,
  );
  await f.message("21:20");
  await f.process();
  expect(
    (await f.call(f.b, "proposals/3/rejections", "POST")).state.proposal
      .rejected,
  ).toBe(true);
  expect((await f.accept(f.a, 3)).status).toBe(409);
  await f.message("21:20");
  await f.process();
  await f.accept(f.a, 4);
  await f.db
    .prepare("UPDATE rooms SET shared_version=2 WHERE id=?")
    .bind(f.room)
    .run();
  expect((await f.accept(f.b, 4)).status).toBe(409);
  await f.toggle(f.b, false);
  const after = (await f.call(f.a, "assistance")).state;
  expect(after.proposal).toBeNull();
  expect(after.agreement).toEqual(confirmed.agreement);
  await f.db
    .prepare("UPDATE rooms SET closed_at='now' WHERE id=?")
    .bind(f.room)
    .run();
  expect((await f.call(f.a, "assistance")).status).toBe(403);
}, 30000);

it("discards model output produced across a consent change", async () => {
  const f = await fixture();
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("NIGHTMATE_LANGUAGE_MODEL", "test");
  await f.toggle(f.a, true);
  await f.toggle(f.b, true);
  await f.message("please review my meal budget");
  const signal = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Response>();
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
    if (String(url).startsWith("https://generativelanguage.googleapis.com/")) {
      signal.resolve();
      return answer.promise;
    }
    return originalFetch(url, options);
  });
  const pending = f.process();
  await signal.promise;
  await f.toggle(f.b, false);
  await f.toggle(f.b, true);
  answer.resolve(
    Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: '{"budgetWon":30000}' }] },
        },
      ],
    }),
  );
  const state = (await pending).state;
  expect(state.proposal).toBeNull();
  expect(state.pending).toBe(false);
}, 30000);
