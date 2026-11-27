import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Miniflare } from "miniflare";
import type { PrivatePlan, SavedCourse } from "../src/types/private-plan";
import type { Env } from "../worker/env";
import { feedbackRoutes, readFeedbackSignals } from "../worker/feedback";
import { planRoutes } from "../worker/plans";

describe("Cloudflare D1 private plans and visit feedback", () => {
  let runtime: Miniflare;
  let env: Env;
  const owner = crypto.randomUUID();
  const visitor = crypto.randomUUID();

  beforeAll(async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    runtime = new Miniflare({
      modules: true,
      script: "export default { fetch(){return new Response()} }",
      d1Databases: ["DB"],
      compatibilityDate: "2025-12-01",
    });
    const db = await runtime.getD1Database("DB");
    for (const name of ["0001_plans", "0004_feedback"]) {
      const migration = readFileSync(
        "worker/migrations/" + name + ".sql",
        "utf8",
      );
      for (const statement of migration
        .split(/;\s*(?=CREATE\s|$)/i)
        .filter((s) => s.trim())) {
        await db.prepare(statement).run();
      }
    }
    env = { DB: db } as unknown as Env;
  }, 30000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await runtime?.dispose();
  });

  async function call<T = PrivatePlan & { currentVersion?: number }>(
    path: string,
    user: string,
    body?: object,
  ) {
    const req = new Request("https://api.test/api/plans" + path, {
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    });
    const response = path.endsWith("/feedback")
      ? await feedbackRoutes(req, env, user)
      : await planRoutes(req, env, user);
    if (!response) throw new Error("Expected matched route");
    return { status: response.status, data: (await response.json()) as T };
  }

  it("preserves the dated public course privately and replays a save across midnight", async () => {
    const input = {
      requestId: crypto.randomUUID(), courseId: "seongsu-jamsil-2026-11-28",
      seoulDate: "2026-11-28", mealTime: "23:30", mealMinutes: 60,
    };
    const created = await call<SavedCourse>("", owner, input);
    expect(created.status).toBe(200);
    expect(created.data.meal).toMatchObject({
      to: "neungdong-minari-seongsu", startAt: "2026-11-28T23:30:00+09:00", costWon: null,
    });
    expect(Date.parse(created.data.meal.endAt)).toBe(Date.parse("2026-11-29T00:30:00+09:00"));
    expect(await call("", owner, input)).toEqual(created);
    expect(await call("/" + created.data.id, owner)).toEqual(created);
    expect((await call("/" + created.data.id, visitor)).status).toBe(404);
    expect((await call("", owner, { ...input, requestId: crypto.randomUUID(), mealTime: "24:30" })).status).toBe(400);
  });

  it("atomically replays writes, keeps private versions and refuses simultaneous stale writes", async () => {
    const input = {
      requestId: crypto.randomUUID(),
      locale: "en",
      seoulDate: "2026-11-27",
      text: "Leave Seongsu after 9pm, dinner for 20,000 won, reach Jamsil by 00:30 tomorrow",
    };
    const [created, replayed] = await Promise.all([
      call("", owner, input),
      call("", owner, input),
    ]);
    expect(created.status).toBe(200);
    expect(created.data.version).toBe(1);
    expect(replayed).toEqual(created);
    const path = "/" + created.data.id;
    expect((await call(path, visitor)).status).toBe(404);
    const candidate = created.data.result.candidates[0];
    const pick = {
      requestId: crypto.randomUUID(),
      baseVersion: 1,
      candidateId: candidate.id,
    };
    expect((await call(path + "/selections", visitor, pick)).status).toBe(404);
    const selected = await call(path + "/selections", owner, pick);
    expect(selected.data.selected).toEqual(candidate);
    expect(await call(path + "/selections", owner, pick)).toEqual(selected);
    const race = await Promise.all(
      [1, 2].map(() =>
        call(path + "/revisions", owner, {
          requestId: crypto.randomUUID(),
          baseVersion: 2,
          text: "식당 고정. 식사 30분 연장",
          locale: "ko",
        }),
      ),
    );
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(race.find((r) => r.status === 409)?.data.currentVersion).toBe(3);
    expect((await call(path, owner)).data.selected).toEqual(candidate);
    const segment = candidate.segments.find(
      (s: { kind: string }) => s.kind === "meal",
    );
    const data = { segmentId: segment!.id, baseVersion: 3 };
    const feedback = (user: string, body: object) =>
      call<{
        code?: string;
        visit: { note: string | null; rating: number | null };
      }>(path + "/feedback", user, { ...data, ...body });
    expect((await feedback(visitor, { action: "complete" })).status).toBe(404);
    expect(
      (await feedback(owner, { action: "save", rating: 5 })).data.code,
    ).toBe("completion_required");
    expect((await feedback(owner, { action: "complete" })).status).toBe(200);
    expect(
      (await feedback(owner, { action: "save", rating: 4, reason: "stroll" }))
        .status,
    ).toBe(400);
    expect(
      (
        await feedback(owner, {
          action: "save",
          rating: 4,
          reason: "wait",
          note: " liked it ",
        })
      ).data.visit.note,
    ).toBe("liked it");
    expect(
      (await call<{ visits: unknown[] }>(path + "/feedback", visitor)).data
        .visits,
    ).toEqual([]);
    const changed = race.find((r) => r.status === 200)!.data.result
      .candidates[0];
    const reselected = await call<{ code: string; currentVersion: number }>(
      path + "/selections",
      owner,
      {
        requestId: crypto.randomUUID(),
        baseVersion: 3,
        candidateId: changed.id,
      },
    );
    expect(reselected.status).toBe(409);
    // A completed segment cannot change. This is not a stale version and a reload cannot fix it.
    expect(reselected.data).toEqual({
      code: "completed_segment_changed",
      currentVersion: 3,
    });
    expect(
      (await feedback(owner, { action: "delete" })).data.visit.rating,
    ).toBe(null);
    expect(
      (await call<{ visits: unknown[] }>(path + "/feedback", owner)).data
        .visits,
    ).toHaveLength(1);
    const walk = candidate.segments.find(
      (s: { kind: string }) => s.kind === "walk",
    );
    expect(
      (await feedback(owner, { action: "complete", segmentId: walk!.id }))
        .status,
    ).toBe(200);
    expect(
      (
        await feedback(owner, {
          action: "save",
          segmentId: walk!.id,
          rating: 2,
          reason: "long_walk",
        })
      ).status,
    ).toBe(200);
    expect(await readFeedbackSignals(env.DB, owner)).toEqual({
      stroll: false,
      shortWalk: true,
    });
    expect(await readFeedbackSignals(env.DB, visitor)).toEqual({
      stroll: false,
      shortWalk: false,
    });
  });
});
