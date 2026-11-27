// Agreement edges from docs/TC_SPEC.md section 10.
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

// Same isolated room schema as tests/worker-agreement.test.ts.
async function room() {
  worker = new Miniflare({
    modules: true,
    script: "export default {}",
    compatibilityDate: "2025-12-01",
    d1Databases: ["DB"],
  });
  const db = await worker.getD1Database("DB");
  await db.exec(`CREATE TABLE rooms(id TEXT PRIMARY KEY,shared_segment TEXT,shared_version INTEGER DEFAULT 1,last_seq INTEGER DEFAULT 0,closed_at TEXT);
CREATE TABLE room_members(room_id TEXT,user_id TEXT,left_at TEXT,PRIMARY KEY(room_id,user_id));
CREATE VIEW active_room_members AS SELECT m.room_id,m.user_id FROM room_members m JOIN rooms r ON r.id=m.room_id WHERE m.left_at IS NULL AND r.closed_at IS NULL;
CREATE TABLE room_messages(room_id TEXT,seq INTEGER,id TEXT PRIMARY KEY,sender_id TEXT,language TEXT,original TEXT);`);
  const migration = await readFile("worker/migrations/0003_agreements.sql", "utf8");
  for (const statement of migration.trim().split(/\r?\n\s*\r?\n/))
    await db.prepare(statement).run();
  const [id, a, b] = [randomUUID(), randomUUID(), randomUUID()];
  await db
    .prepare("INSERT INTO rooms(id,shared_segment) VALUES (?,?)")
    .bind(
      id,
      JSON.stringify({
        id: "dinner",
        kind: "meal",
        placeId: "meal",
        startAt: "2026-11-27T20:30:00+09:00",
        endAt: "2026-11-27T21:00:00+09:00",
        costWon: 12000,
      }),
    )
    .run();
  await db
    .prepare("INSERT INTO room_members(room_id,user_id) VALUES (?,?),(?,?)")
    .bind(id, a, id, b)
    .run();
  const env = { DB: db } as unknown as Env;
  async function call(user: string, path: string, method = "GET", body?: object) {
    const response = await agreementRoutes(
      new Request("http://example.org/api/rooms/" + id + "/" + path, {
        method,
        body: body && JSON.stringify(body),
      }),
      env,
      user,
    );
    if (!response) throw Error("No matching route");
    return { status: response.status, state: await response.json() };
  }
  let seq = 0;
  async function message(text: string) {
    seq++;
    await db.batch([
      db
        .prepare("INSERT INTO room_messages VALUES(?,?,?,?,?,?)")
        .bind(id, seq, randomUUID(), a, "ko", text),
      db.prepare("UPDATE rooms SET last_seq=? WHERE id=?").bind(seq, id),
    ]);
  }
  await call(a, "assistance", "PUT", { enabled: true });
  await call(b, "assistance", "PUT", { enabled: true });
  return {
    a,
    b,
    message,
    process: () => call(a, "proposals", "POST"),
    accept: (u: string, v: number) => call(u, `proposals/${v}/acceptances`, "POST"),
    state: (u: string) => call(u, "assistance"),
  };
}

it("TC-AGR-12: 25 new messages are processed 24 at a time", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const r = await room();
  for (let i = 0; i < 24; i++) await r.message("hello");
  await r.message("21:00");
  const first = (await r.process()).state;
  expect(first.proposal).toBeNull();
  expect(first.pending).toBe(true);
  const second = (await r.process()).state;
  expect(second.pending).toBe(false);
  expect(second.proposal.card.time).toBe("2026-11-27T21:00:00+09:00");
  expect(second.proposal.card.evidence).toHaveLength(1);
}, 30000);

it("TC-AGR-14: a model answer that finishes after a newer message is discarded", async () => {
  const r = await room();
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("NIGHTMATE_LANGUAGE_MODEL", "test");
  await r.message("please review my meal budget");
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<Response>();
  const originalFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((url, options) => {
    if (String(url).startsWith("https://generativelanguage.googleapis.com/")) {
      started.resolve();
      return answer.promise;
    }
    return originalFetch(url, options);
  });
  const pending = r.process();
  await started.promise;
  await r.message("actually never mind");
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
  expect(state.pending).toBe(true);
}, 30000);

it("TC-AGR-27: a clarification card cannot be accepted", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const r = await room();
  await r.message("3시");
  const card = (await r.process()).state.proposal;
  expect(card.card.question).toBe("clarify");
  const response = await r.accept(r.a, card.version);
  expect(response.status).toBe(409);
  expect(response.state.conflict).toBe(true);
  expect((await r.state(r.b)).state.agreement).toBeNull();
}, 30000);

it("TC-AGR-23: repeated acceptance by one member counts once and confirms nothing", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const r = await room();
  await r.message("21:00");
  const { version } = (await r.process()).state.proposal;
  await Promise.all([r.accept(r.a, version), r.accept(r.a, version)]);
  const state = (await r.state(r.a)).state;
  expect(state.proposal.votes).toBe(1);
  expect(state.agreement).toBeNull();
}, 30000);
