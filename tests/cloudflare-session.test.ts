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
