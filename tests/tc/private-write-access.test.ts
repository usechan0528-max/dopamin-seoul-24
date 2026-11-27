import { expect, it } from "vitest";
import { createTestD1 } from "./sqlite-d1";
import worker from "../../worker/index";
import type { Env } from "../../worker/env";

it("TC-SEC-01/04: a third session cannot write to another traveler's plan or a two-member room", async () => {
  const { db, sql, close } = createTestD1();
  try {
    const env = { DB: db } as Env;
    const origin = "https://nightmate.test/api/";
    const session = await worker.fetch(new Request(origin + "session", { method: "POST" }), env);
    const cookie = session.headers.get("set-cookie")!.split(";")[0];
    const [plan, listing, application, room, message] = Array.from({ length: 5 }, () => crypto.randomUUID());
    sql.prepare("INSERT INTO private_plans VALUES (?,'owner',1,?)").run(plan, '{"snapshotId":"boundary","selected":{"segments":[{"id":"meal","kind":"meal"}]}}');
    sql.prepare("INSERT INTO companion_listings VALUES (?,'owner','k',?,'{}','en','2099-01-01',0)").run(listing, plan);
    sql.prepare("INSERT INTO companion_applications VALUES (?,?,'guest')").run(application, listing);
    sql.prepare("INSERT INTO rooms(id,listing_id,application_id,shared_segment) VALUES (?,?,?,'{}')").run(room, listing, application);
    sql.prepare("INSERT INTO room_messages VALUES (?,?,1,'owner','k','hello','en','{}')").run(message, room);
    const key = crypto.randomUUID();
    const checks: [string, object, number, string?][] = [
      ["plans/" + plan + "/selections", { baseVersion: 1, requestId: key, candidateId: "dinner" }, 404],
      ["plans/" + plan + "/revisions", { baseVersion: 1, requestId: key, locale: "en", text: "extend dinner" }, 404],
      ["plans/" + plan + "/feedback", { action: "complete", baseVersion: 1, segmentId: "meal" }, 404],
      ["listings", { planId: plan, segmentId: "meal", requestId: key, language: "en", deadline: "2099-01-01" }, 403],
      ["applications/" + application + "/approval", {}, 403],
      ["rooms/" + room + "/messages", { requestId: key, original: "hello", language: "en" }, 403],
      ["rooms/" + room + "/messages/" + message + "/translation", { locale: "ko" }, 403],
      ["rooms/" + room + "/leave", {}, 403],
      ["rooms/" + room + "/block", {}, 403],
      ["rooms/" + room + "/report", { reason: "reason" }, 403],
      ["rooms/" + room + "/socket", {}, 403],
      ["rooms/" + room + "/assistance", { enabled: true }, 403, "PUT"],
      ["rooms/" + room + "/proposals", {}, 403],
      ["rooms/" + room + "/proposals/1/acceptances", {}, 403],
      ["rooms/" + room + "/proposals/1/rejections", {}, 403],
    ];
    for (const [path, body, status, method = "POST"] of checks) {
      const response = await worker.fetch(new Request(origin + path, {
        method, headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
      }), env);
      expect(response.status, path).toBe(status);
      expect(response.headers.get("Cache-Control"), path).toBe("private, no-store");
    }
    expect(sql.prepare("SELECT version FROM private_plans").get()).toEqual({ version: 1 });
    expect(sql.prepare("SELECT closed_at,last_seq FROM rooms").get()).toEqual({ closed_at: null, last_seq: 1 });
  } finally { close(); }
});
