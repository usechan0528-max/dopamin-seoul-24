import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../../worker/env";
import { planRoutes } from "../../worker/plans";
import { feedbackRoutes, readFeedbackSignals } from "../../worker/feedback";
import * as languageInput from "@/services/language-input";
import { createTestD1 } from "./sqlite-d1";
import type { PrivatePlan } from "@/types/private-plan";

const sampleEn =
  "Leave Seongsu after 9pm, dinner for 20,000 won, reach Jamsil by 00:30 tomorrow";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function createHarness() {
  const ctx = createTestD1();
  const env = { DB: ctx.db } as unknown as Env;
  const owner = crypto.randomUUID();
  const other = crypto.randomUUID();

  async function call<T = Record<string, unknown>>(
    path: string,
    user: string,
    options: { method?: string; body?: unknown; rawBody?: string } = {},
  ) {
    const method = options.method ?? (options.body !== undefined || options.rawBody !== undefined ? "POST" : "GET");
    const body =
      options.rawBody !== undefined
        ? options.rawBody
        : options.body !== undefined
          ? JSON.stringify(options.body)
          : undefined;
    const req = new Request("https://api.test/api/plans" + path, {
      method,
      body,
    });
    const res = path.endsWith("/feedback")
      ? await feedbackRoutes(req, env, user)
      : await planRoutes(req, env, user);
    if (!res) throw new Error("Unmatched route: " + path);
    return { status: res.status, headers: res.headers, data: (await res.json()) as T };
  }

  return { ...ctx, env, owner, other, call };
}

describe("TC-PLN: 개인 일정 API 및 DB 제약 (worker/plans.ts, 0001_plans.sql)", () => {
  it("TC-PLN-01~13, TC-SEC-02: 생성, 멱등 재생, 입력 검증, 405, SQL 주입 방어", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const h = createHarness();
    try {
      const reqId = crypto.randomUUID();
      const created = await h.call<PrivatePlan>("", h.owner, {
        body: { requestId: reqId, locale: "en", seoulDate: "2026-11-27", text: sampleEn },
      });
      expect(created.status).toBe(200);
      expect(created.data.version).toBe(1);
      expect(created.data.selected).toBeNull();
      expect(created.data.result.candidates.map((c) => c.id)).toEqual(["dinner", "stroll"]);

      // TC-PLN-02: check the stored heads as well as both response bodies.
      const parallelBody = { requestId: crypto.randomUUID(), locale: "en", text: sampleEn };
      const parallel = await Promise.all([h.call("", h.other, { body: parallelBody }), h.call("", h.other, { body: parallelBody })]);
      expect(parallel.map((r) => r.status)).toEqual([200, 200]);
      expect(parallel[1].data).toEqual(parallel[0].data);
      expect(h.sql.prepare("SELECT count(*) AS n FROM private_plans WHERE owner_id=?").get(h.other)).toEqual({ n: 1 });

      // TC-PLN-03: 같은 requestId로 다른 본문 재전송 → 첫 결과 재생
      const replayed = await h.call<PrivatePlan>("", h.owner, {
        body: { requestId: reqId, locale: "ko", seoulDate: "2026-11-27", text: "다른 문장" },
      });
      expect(replayed.status).toBe(200);
      expect(replayed.data).toEqual(created.data);

      // TC-PLN-04 & TC-SEC-02: requestId 누락 / UUID 아님 / SQL 주입 문자열 → 400 invalid_id
      for (const badId of [undefined, "not-a-uuid", "' OR 1=1 --"]) {
        const res = await h.call("", h.owner, {
          body: { requestId: badId, locale: "en", text: sampleEn },
        });
        expect(res.status).toBe(400);
        expect(res.data).toEqual({ code: "invalid_id" });
      }

      // TC-PLN-05: 배열 / null / 깨진 JSON → 400 invalid_body
      for (const rawBody of ["[]", "null", "{broken"]) {
        const res = await h.call("", h.owner, { method: "POST", rawBody });
        expect(res.status).toBe(400);
        expect(res.data).toEqual({ code: "invalid_body" });
      }

      // TC-PLN-06: text 길이 8000(진행) / 8001 / 공백만 / 숫자 → 400 invalid_input
      const at8000 = await h.call("", h.owner, {
        body: { requestId: crypto.randomUUID(), locale: "ko", text: "가".repeat(8000) },
      });
      expect(at8000.status).toBe(200); // clarification
      for (const badText of ["가".repeat(8001), "   ", 123]) {
        const res = await h.call("", h.owner, {
          body: { requestId: crypto.randomUUID(), locale: "ko", text: badText },
        });
        expect(res.status).toBe(400);
        expect(res.data).toEqual({ code: "invalid_input" });
      }

      // TC-PLN-07: locale fr / "" → 400 invalid_input
      for (const locale of ["fr", ""]) {
        const res = await h.call("", h.owner, {
          body: { requestId: crypto.randomUUID(), locale, text: sampleEn },
        });
        expect(res.status).toBe(400);
        expect(res.data).toEqual({ code: "invalid_input" });
      }

      // TC-PLN-08: 미지원 snapshotId → 400 unknown_snapshot
      expect(
        await h.call("", h.owner, {
          body: { requestId: crypto.randomUUID(), locale: "en", text: sampleEn, snapshotId: "fake" },
        }),
      ).toMatchObject({ status: 400, data: { code: "unknown_snapshot" } });

      // TC-PLN-09: seoulDate 2026-02-30, 2026-2-1 → 400; 윤일 2028-02-29 → 통과(200)
      for (const badDate of ["2026-02-30", "2026-2-1"]) {
        expect(
          await h.call("", h.owner, {
            body: { requestId: crypto.randomUUID(), locale: "en", text: sampleEn, seoulDate: badDate },
          }),
        ).toMatchObject({ status: 400, data: { code: "invalid_date" } });
      }
      expect(
        (
          await h.call("", h.owner, {
            body: { requestId: crypto.randomUUID(), locale: "en", text: sampleEn, seoulDate: "2028-02-29" },
          })
        ).status,
      ).toBe(200);

      // TC-PLN-10: 도착 기한 누락 → 200 clarification, 저장 없음
      const beforeCount = (h.sql.prepare("SELECT count(*) AS c FROM private_plans").get() as { c: number }).c;
      const clarifyRes = await h.call("", h.owner, {
        body: {
          requestId: crypto.randomUUID(),
          locale: "ko",
          seoulDate: "2026-11-27",
          text: "22:15 성수에서 식사하고 산책한 뒤 까지 잠실에 도착하고 싶어요. 예산은 20000원입니다.",
        },
      });
      expect(clarifyRes.status).toBe(200);
      expect(clarifyRes.data).toMatchObject({ kind: "clarification", question: expect.stringMatching(/도착/) });
      expect((h.sql.prepare("SELECT count(*) AS c FROM private_plans").get() as { c: number }).c).toBe(beforeCount);

      // TC-PLN-11: 모델 설정 + 실패 + 자유 문장 → 503 kind:"error", original 보존
      vi.stubEnv("GEMINI_API_KEY", "k");
      vi.stubEnv("NIGHTMATE_LANGUAGE_MODEL", "m");
      vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("down"));
      const modelErr = await h.call("", h.owner, {
        body: { requestId: crypto.randomUUID(), locale: "ko", seoulDate: "2026-11-27", text: "성수 근처 놀 곳" },
      });
      expect(modelErr.status).toBe(503);
      expect(modelErr.data).toEqual({
        kind: "error",
        original: "성수 근처 놀 곳",
        retryable: true,
      });

      // TC-PLN-13: GET /api/plans, PUT /api/plans/{id} → 405
      expect((await h.call("", h.owner, { method: "GET" })).status).toBe(405);
      expect(
        (await h.call("/" + created.data.id, h.owner, { method: "PUT" })).status,
      ).toBe(405);
    } finally {
      h.close();
    }
  });

  it("TC-PLN-20~36: 복원·대문자 UUID·선택·버전충돌·requestId 재사용·완료 구간 보존·방어 분기", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const h = createHarness();
    try {
      const created = await h.call<PrivatePlan>("", h.owner, {
        body: {
          requestId: crypto.randomUUID(),
          locale: "en",
          seoulDate: "2026-11-27",
          text: "Start in Seongsu at 22:15, have dinner and a walk, then arrive in Jamsil by 00:15. Budget 20000 KRW.",
        },
      });
      const planId = created.data.id;

      // TC-PLN-21: 타인 조회·선택·수정 모두 404
      expect((await h.call("/" + planId, h.other)).status).toBe(404);
      expect(
        (
          await h.call(`/${planId}/selections`, h.other, {
            body: { requestId: crypto.randomUUID(), baseVersion: 1, candidateId: "dinner" },
          })
        ).status,
      ).toBe(404);

      // TC-PLN-22: 대문자 UUID 정규화 조회
      const upper = await h.call<PrivatePlan>("/" + planId.toUpperCase(), h.owner);
      expect(upper.status).toBe(200);
      expect(upper.data).toEqual(created.data);
      expect(await h.call(`/${planId}/revisions`, h.other, {
        body: { baseVersion: 1, requestId: crypto.randomUUID(), locale: "ko", text: "식사 30분 연장" },
      })).toMatchObject({ status: 404, data: { code: "not_found" } });

      // TC-PLN-25: 선택 전 수정 → 409 selection_required
      expect(
        await h.call(`/${planId}/revisions`, h.owner, {
          body: { requestId: crypto.randomUUID(), baseVersion: 1, locale: "ko", text: "식사 30분 연장" },
        }),
      ).toMatchObject({ status: 409, data: { code: "selection_required" } });

      // TC-PLN-24: 없는 candidateId → 400 unknown_candidate
      expect(
        await h.call(`/${planId}/selections`, h.owner, {
          body: { requestId: crypto.randomUUID(), baseVersion: 1, candidateId: "nope" },
        }),
      ).toMatchObject({ status: 400, data: { code: "unknown_candidate" } });

      // TC-PLN-26: 잘못된 baseVersion → 400 invalid_version
      for (const baseVersion of [0, -1, 1.5, "2", 2147483648]) {
        expect(
          await h.call(`/${planId}/selections`, h.owner, {
            body: { requestId: crypto.randomUUID(), baseVersion, candidateId: "dinner" },
          }),
        ).toMatchObject({ status: 400, data: { code: "invalid_version" } });
      }

      for (const baseVersion of [0, -1, 1.5, "2", 2147483648]) {
        expect(await h.call(`/${planId}/revisions`, h.owner, {
          body: { requestId: crypto.randomUUID(), baseVersion, locale: "ko", text: "식사 30분 연장" },
        })).toMatchObject({ status: 400, data: { code: "invalid_version" } });
      }

      // TC-PLN-23: v1에서 dinner 선택 → v2
      const pickReq = crypto.randomUUID();
      const selected = await h.call<PrivatePlan>(`/${planId}/selections`, h.owner, {
        body: { requestId: pickReq, baseVersion: 1, candidateId: "dinner" },
      });
      expect(selected.status).toBe(200);
      expect(selected.data.version).toBe(2);
      expect(selected.data.selected).toEqual(created.data.result.candidates[0]);

      // TC-PLN-30: hide only the first history read, as when its snapshot preceded the commit.
      const prepare = h.db.prepare.bind(h.db);
      const firstRead = vi.spyOn(h.db, "prepare").mockImplementationOnce(query => {
        expect(query).toContain("FROM private_plan_versions");
        const statement = prepare(query);
        const bind = statement.bind.bind(statement);
        vi.spyOn(statement, "bind").mockImplementationOnce((...values) => {
          const bound = bind(...values);
          vi.spyOn(bound, "first").mockResolvedValueOnce(null);
          return bound;
        });
        return statement;
      });
      expect(await h.call(`/${planId}/selections`, h.owner, {
        body: { requestId: pickReq, baseVersion: 1, candidateId: "dinner" },
      })).toMatchObject({ status: 200, data: selected.data });
      firstRead.mockRestore();

      // TC-PLN-29: 같은 requestId를 다른 baseVersion 또는 다른 planId에 재사용 → 409 request_id_reused
      expect(
        await h.call(`/${planId}/selections`, h.owner, {
          body: { requestId: pickReq, baseVersion: 2, candidateId: "dinner" },
        }),
      ).toMatchObject({ status: 409, data: { code: "request_id_reused" } });
      expect(
        await h.call(`/${crypto.randomUUID()}/selections`, h.owner, {
          body: { requestId: pickReq, baseVersion: 1, candidateId: "dinner" },
        }),
      ).toMatchObject({ status: 409, data: { code: "request_id_reused" } });

      // TC-PLN-27: 오래된 baseVersion → 409 version_conflict + currentVersion: 2
      expect(
        await h.call(`/${planId}/revisions`, h.owner, {
          body: { requestId: crypto.randomUUID(), baseVersion: 1, locale: "ko", text: "식사 30분 연장" },
        }),
      ).toMatchObject({ status: 409, data: { code: "version_conflict", currentVersion: 2 } });

      // TC-PLN-31 & 33: 식당 고정 + 30분 연장 (v3) → 새 후보 재선택 (v4)
      const rev = await h.call<PrivatePlan>(`/${planId}/revisions`, h.owner, {
        body: {
          requestId: crypto.randomUUID(),
          baseVersion: 2,
          locale: "ko",
          text: "식당 고정. 식사 30분 연장",
        },
      });
      expect(rev.status).toBe(200);
      expect(rev.data.version).toBe(3);
      expect(rev.data.result.candidates[0].segments.find((s) => s.kind === "meal")?.minutes).toBe(60);
      expect(rev.data.result.candidates[0].segments.find((s) => s.kind === "stroll")?.minutes).toBe(5);

      // TC-PLN-35: 첫 구간(seongsu-meal) 완료 후, 첫 구간은 동일하고 이후 식사만 바뀐 후보 선택 → 200
      const firstWalkId = selected.data.selected!.segments[0].id;
      expect(
        (
          await h.call(`/${planId}/feedback`, h.owner, {
            body: { action: "complete", baseVersion: 3, segmentId: firstWalkId },
          })
        ).status,
      ).toBe(200);
      const reselected = await h.call<PrivatePlan>(`/${planId}/selections`, h.owner, {
        body: { requestId: crypto.randomUUID(), baseVersion: 3, candidateId: "dinner" },
      });
      expect(reselected.status).toBe(200);
      expect(reselected.data.version).toBe(4);
      expect(reselected.data.selected!.request).toEqual(rev.data.result.candidates[0].request);
      expect(reselected.data.selected!.segments.find((s) => s.kind === "meal")?.from).toBe("meal");

      // TC-PLN-34 & 36: 식당 구간 완료 후 식사 연장을 시도하면 visit_feedback의 완료 구간이 합쳐져 잠김
      const mealId = reselected.data.selected!.segments.find((s) => s.kind === "meal")!.id;
      expect(
        (
          await h.call(`/${planId}/feedback`, h.owner, {
            body: { action: "complete", baseVersion: 4, segmentId: mealId },
          })
        ).status,
      ).toBe(200);
      const blockedRev = await h.call<PrivatePlan>(`/${planId}/revisions`, h.owner, {
        body: { requestId: crypto.randomUUID(), baseVersion: 4, locale: "ko", text: "식사 5분 연장" },
      });
      expect(blockedRev.status).toBe(200);
      expect(blockedRev.data.result.conflicts).toContain("locked");

      // TC-PLN-32: 방어 분기 (생성에 change intent 반환 → 422 unexpected_intent)
      vi.spyOn(languageInput, "interpret").mockResolvedValueOnce({
        kind: "change",
        change: { extendMealMinutes: 10 },
      });
      expect(
        await h.call("", h.owner, {
          body: { requestId: crypto.randomUUID(), locale: "ko", text: sampleEn },
        }),
      ).toMatchObject({ status: 422, data: { code: "unexpected_intent" } });
    } finally {
      h.close();
    }
  });

  it("TC-PLN-40~43: DB CHECK 제약 및 트리거 (advance_private_plan, base_version=0)", () => {
    const h = createHarness();
    try {
      const pid = crypto.randomUUID();
      const validState = JSON.stringify({ snapshotId: "boundary-2026-11-27" });
      // TC-PLN-41: snapshotId 없는 상태 JSON → CHECK 위반
      expect(() =>
        h.sql
          .prepare("INSERT INTO private_plans(id,owner_id,version,state) VALUES(?,?,1,?)")
          .run(pid, h.owner, JSON.stringify({})),
      ).toThrow();

      // 정상 생성 + TC-PLN-43: base_version=0 삽입 정상 통과
      h.sql
        .prepare("INSERT INTO private_plans(id,owner_id,version,state) VALUES(?,?,1,?)")
        .run(pid, h.owner, validState);
      h.sql
        .prepare(
          "INSERT INTO private_plan_versions(plan_id,owner_id,request_id,base_version,version,state) VALUES(?,?,?,0,1,?)",
        )
        .run(pid, h.owner, crypto.randomUUID(), validState);

      // TC-PLN-40: version != base_version + 1 → CHECK 위반
      expect(() =>
        h.sql
          .prepare(
            "INSERT INTO private_plan_versions(plan_id,owner_id,request_id,base_version,version,state) VALUES(?,?,?,1,3,?)",
          )
          .run(pid, h.owner, crypto.randomUUID(), validState),
      ).toThrow();

      // TC-PLN-42: 버전 삽입 시 advance_private_plan 트리거로 private_plans 자동 갱신
      const v2State = JSON.stringify({ snapshotId: "boundary-2026-11-27", updated: true });
      h.sql
        .prepare(
          "INSERT INTO private_plan_versions(plan_id,owner_id,request_id,base_version,version,state) VALUES(?,?,?,1,2,?)",
        )
        .run(pid, h.owner, crypto.randomUUID(), v2State);
      const head = h.sql
        .prepare("SELECT version, state FROM private_plans WHERE id=?")
        .get(pid) as { version: number; state: string };
      expect(head).toEqual({ version: 2, state: v2State });
    } finally {
      h.close();
    }
  });
});

describe("TC-FDB: 방문 완료와 후기 (worker/feedback.ts, 0004_feedback.sql)", () => {
  it("TC-FDB-01~18: 완료·저장·수정·삭제·경계값·이유조합·이모지140자·신호·DB오류·연쇄삭제", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const h = createHarness();
    try {
      const created = await h.call<PrivatePlan>("", h.owner, {
        body: { requestId: crypto.randomUUID(), locale: "en", seoulDate: "2026-11-27", text: sampleEn },
      });
      const planId = created.data.id;
      const selected = await h.call<PrivatePlan>(`/${planId}/selections`, h.owner, {
        body: { requestId: crypto.randomUUID(), baseVersion: 1, candidateId: "dinner" },
      });
      const segments = selected.data.selected!.segments;
      const mealSeg = segments.find((s) => s.kind === "meal")!;
      const strollSeg = segments.find((s) => s.kind === "stroll")!;
      const walkSeg = segments.find((s) => s.kind === "walk")!;
      const rideSeg = segments.find((s) => s.kind === "ride")!;

      // TC-FDB-02: 완료 전 save → 409 completion_required
      expect(
        await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating: 4 },
        }),
      ).toMatchObject({ status: 409, data: { code: "completion_required" } });

      // TC-FDB-01 & 14: complete 및 중복 complete 모두 200, 기록 1개
      expect(
        (await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "complete", baseVersion: 2, segmentId: mealSeg.id },
        })).status,
      ).toBe(200);
      expect(
        (await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "complete", baseVersion: 2, segmentId: mealSeg.id },
        })).status,
      ).toBe(200);
      expect(
        (await h.call<{ visits: unknown[] }>(`/${planId}/feedback`, h.owner)).data.visits,
      ).toHaveLength(1);

      expect((await h.call(`/${planId}/feedback`, h.owner)).data.visits).toEqual([
        expect.objectContaining({ rating: null }),
      ]);
      expect(await h.call(`/${planId}/feedback`, h.owner, {
        body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating: 4, reason: "wait", note: " liked it " },
      })).toMatchObject({ status: 200, data: { visit: { rating: 4, note: "liked it" } } });

      // TC-FDB-05 & 06: 타인 complete 404, GET visits:[]
      expect(
        (await h.call(`/${planId}/feedback`, h.other, {
          body: { action: "complete", baseVersion: 2, segmentId: mealSeg.id },
        })).status,
      ).toBe(404);
      expect(
        (await h.call(`/${planId}/feedback`, h.other)).data,
      ).toEqual({ visits: [] });

      // TC-FDB-07 & 08: 오래된 baseVersion 409, 없는 segmentId 400
      expect(
        await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "complete", baseVersion: 1, segmentId: mealSeg.id },
        }),
      ).toMatchObject({ status: 409, data: { code: "version_conflict", currentVersion: 2 } });
      expect(
        await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "complete", baseVersion: 2, segmentId: "unknown-seg" },
        }),
      ).toMatchObject({ status: 400, data: { code: "unknown_segment" } });

      // TC-FDB-09: 평점 경계 0, 6, 2.5, "5" → 400; 1·5 → 200
      for (const rating of [0, 6, 2.5, "5"]) {
        expect(
          (await h.call(`/${planId}/feedback`, h.owner, {
            body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating },
          })).status,
        ).toBe(400);
      }
      for (const rating of [1, 5]) {
        expect(
          (await h.call(`/${planId}/feedback`, h.owner, {
            body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating },
          })).status,
        ).toBe(200);
      }

      expect((await h.call(`/${planId}/feedback`, h.owner, {
        body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating: 4, note: "a".repeat(140) },
      })).status).toBe(200);

      // TC-FDB-11 & 12: 메모 140자, 이모지 140개 허용 / 141자 400 / 공백만 null
      expect(
        (await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating: 4, note: "😀".repeat(140) },
        })).status,
      ).toBe(200);
      expect(
        (await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating: 4, note: "a".repeat(141) },
        })).status,
      ).toBe(400);
      expect(
        (await h.call<{ visit: { note: string | null } }>(`/${planId}/feedback`, h.owner, {
          body: { action: "save", baseVersion: 2, segmentId: mealSeg.id, rating: 4, note: "   " },
        })).data.visit.note,
      ).toBeNull();

      // TC-FDB-13: 잘못된 action / baseVersion / segmentId → 400
      for (const bad of [
        { action: "remove", baseVersion: 2, segmentId: mealSeg.id },
        { action: "complete", baseVersion: 0, segmentId: mealSeg.id },
        { action: "complete", baseVersion: 2, segmentId: "" },
      ]) {
        expect((await h.call(`/${planId}/feedback`, h.owner, { body: bad })).status).toBe(400);
      }

      // TC-FDB-10, 15, 16: 구간↔이유 조합 및 평점 3 신호 경계
      for (const seg of [strollSeg, walkSeg, rideSeg]) {
        await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "complete", baseVersion: 2, segmentId: seg.id },
        });
      }
      for (const seg of [mealSeg, strollSeg, walkSeg, rideSeg]) {
        for (const reason of ["wait", "stroll", "long_walk"]) {
          const allowed = reason === (seg.kind === "meal" ? "wait" : seg.kind === "stroll" ? "stroll" : "long_walk");
          const response = await h.call(`/${planId}/feedback`, h.owner, {
            body: { action: "save", baseVersion: 2, segmentId: seg.id, rating: 3, reason },
          });
          expect(response.status).toBe(allowed ? 200 : 400);
          if (!allowed) expect(response.data).toEqual({ code: "invalid_feedback" });
        }
      }
      // 불일치 이유 → 400
      expect(
        (await h.call(`/${planId}/feedback`, h.owner, {
          body: { action: "save", baseVersion: 2, segmentId: strollSeg.id, rating: 5, reason: "wait" },
        })).status,
      ).toBe(400);
      // 평점 3 → 신호 모두 false
      await h.call(`/${planId}/feedback`, h.owner, {
        body: { action: "save", baseVersion: 2, segmentId: strollSeg.id, rating: 3, reason: "stroll" },
      });
      await h.call(`/${planId}/feedback`, h.owner, {
        body: { action: "save", baseVersion: 2, segmentId: rideSeg.id, rating: 3, reason: "long_walk" },
      });
      expect(await readFeedbackSignals(h.db, h.owner)).toEqual({
        stroll: false,
        shortWalk: false,
      });

      // 평점 4 stroll + 평점 2 ride(long_walk) → 둘 다 true
      await h.call(`/${planId}/feedback`, h.owner, {
        body: { action: "save", baseVersion: 2, segmentId: strollSeg.id, rating: 4, reason: "stroll" },
      });
      await h.call(`/${planId}/feedback`, h.owner, {
        body: { action: "save", baseVersion: 2, segmentId: rideSeg.id, rating: 2, reason: "long_walk" },
      });
      expect(await readFeedbackSignals(h.db, h.owner)).toEqual({
        stroll: true,
        shortWalk: true,
      });

      // TC-PLN-12: the opted-out request bypasses stored review signals altogether.
      const querySpy = vi.spyOn(h.db, "prepare");
      const noFeedback = await h.call<PrivatePlan>("", h.owner, {
        body: { requestId: crypto.randomUUID(), locale: "en", text: sampleEn, useFeedback: false },
      });
      expect(noFeedback.status).toBe(200);
      expect(noFeedback.data.result.candidates.map(c => c.id)).toEqual(["dinner", "stroll"]);
      expect(querySpy.mock.calls.some(([q]) => q.includes("FROM visit_feedback"))).toBe(false);
      querySpy.mockRestore();

      // TC-FDB-04: delete 시 평점·이유·메모 null, 방문 완료는 유지
      const deleted = await h.call<{ visit: { rating: number | null; reason: string | null; note: string | null } }>(
        `/${planId}/feedback`,
        h.owner,
        { body: { action: "delete", baseVersion: 2, segmentId: strollSeg.id } },
      );
      expect(deleted.data.visit).toMatchObject({ rating: null, reason: null, note: null });

      // TC-FDB-17: readFeedbackSignals DB 오류 시 undefined 반환
      const brokenDb = {
        prepare: () => {
          throw new Error("boom");
        },
      } as unknown as Env["DB"];
      expect(await readFeedbackSignals(brokenDb, h.owner)).toBeUndefined();

      // TC-FDB-17: read failure on optional feedback still permits creation.
      const prepare = h.db.prepare.bind(h.db);
      vi.spyOn(h.db, "prepare").mockImplementation((query) => {
        if (query.includes("FROM visit_feedback") && query.includes("EXISTS")) throw new Error("unavailable");
        return prepare(query);
      });
      expect(await h.call("", h.owner, {
        body: { requestId: crypto.randomUUID(), locale: "en", text: sampleEn, seoulDate: "2026-11-27" },
      })).toMatchObject({ status: 200, data: { version: 1 } });
      // TC-FDB-18: 일정 삭제 시 방문 기록 연쇄 삭제
      h.sql.prepare("DELETE FROM private_plans WHERE id=?").run(planId);
      expect(
        (h.sql.prepare("SELECT count(*) AS c FROM visit_feedback WHERE plan_id=?").get(planId) as { c: number }).c,
      ).toBe(0);
    } finally {
      h.close();
    }
  });
});

describe("saved public course input and immutable head", () => {
  const course = {
    courseId: "seongsu-jamsil-2026-11-28",
    seoulDate: "2028-02-29",
    mealTime: "23:59",
    mealMinutes: 60,
  };

  it.each([
    ["00:00", 30, "2028-02-29T00:30:00+09:00"],
    ["23:00", 60, "2028-03-01T00:00:00+09:00"],
    ["23:59", 90, "2028-03-01T01:29:00+09:00"],
  ] as const)("stores %s for %i minutes and refuses edits", async (mealTime, mealMinutes, expectedEnd) => {
    const h = createHarness();
    try {
      const created = await h.call<import("@/types/private-plan").SavedCourse>("", h.owner, {
        body: { ...course, mealTime, mealMinutes, requestId: crypto.randomUUID() },
      });
      expect(created.status).toBe(200);
      expect(created.data).toMatchObject({
        snapshotId: course.courseId, courseDate: course.seoulDate, version: 1,
        meal: { id: "course-meal", kind: "meal", startAt: course.seoulDate + "T" + mealTime + ":00+09:00", costWon: null },
      });
      expect(Date.parse(created.data.meal.endAt)).toBe(Date.parse(expectedEnd));
      const path = "/" + created.data.id;
      for (const action of ["selections", "revisions"]) {
        expect(await h.call(path + "/" + action, h.owner, {
          body: { baseVersion: 1, requestId: crypto.randomUUID() },
        })).toMatchObject({ status: 409, data: { code: "saved_course" } });
      }
      expect(await h.call(path, h.owner)).toMatchObject({ status: 200, data: created.data });
    } finally {
      h.close();
    }
  });

  it.each([
    { courseId: "unknown" }, { courseId: null },
    { seoulDate: null }, { seoulDate: "2027-02-29" }, { seoulDate: "2028-2-29" },
    { mealTime: null }, { mealTime: "24:00" }, { mealTime: "23:60" }, { mealTime: "9:30" },
    { mealMinutes: "60" }, { mealMinutes: 29 }, { mealMinutes: 45 }, { mealMinutes: 91 },
  ])("rejects invalid course fields %j without saving a head", async (invalid) => {
    const h = createHarness();
    try {
      expect(await h.call("", h.owner, {
        body: { ...course, ...invalid, requestId: crypto.randomUUID() },
      })).toMatchObject({ status: 400, data: { code: "invalid_course" } });
      expect(h.sql.prepare("SELECT count(*) AS n FROM private_plans").get()).toEqual({ n: 0 });
    } finally {
      h.close();
    }
  });
});
