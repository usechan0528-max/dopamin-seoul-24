import { afterEach, describe, expect, it, vi } from "vitest";
import type { DurableObjectNamespace } from "@cloudflare/workers-types";
import type { Env } from "../../worker/env";
import { roomRoutes } from "../../worker/rooms";
import { agreementRoutes } from "../../worker/agreement";
import { connectRoom, issueTicket, notifyRoom, RoomEvents } from "../../worker/realtime";
import * as languageInput from "@/services/language-input";
import { createTestD1 } from "./sqlite-d1";

function createRoomHarness() {
  const ctx = createTestD1();
  const notifyCalls: string[] = [];
  const doFetch = vi.fn(async () => {
    notifyCalls.push("notify");
    return new Response(null, { status: 204 });
  });
  const env = {
    DB: ctx.db,
    ROOMS: {
      idFromName: vi.fn((name: string) => ({ name })),
      get: vi.fn(() => ({ fetch: doFetch })),
    } as unknown as DurableObjectNamespace,
  } as unknown as Env;

  const owner = crypto.randomUUID();
  const guest = crypto.randomUUID();
  const guest2 = crypto.randomUUID();
  const outsider = crypto.randomUUID();

  function seedPlan(user: string, selected = true) {
    const planId = crypto.randomUUID();
    const state = selected
      ? {
          snapshotId: "boundary-2026-11-27",
          input: { text: "PRIVATE_INPUT_SECRET" },
          selected: {
            snapshotId: "boundary-2026-11-27",
            segments: [
              {
                id: "meal",
                kind: "meal",
                to: "meal",
                startAt: "2026-11-27T20:30:00+09:00",
                endAt: "2026-11-27T21:00:00+09:00",
                costWon: 12000,
                secretNote: "HIDDEN",
              },
              {
                id: "stroll-meal",
                kind: "stroll",
                to: "meal",
                startAt: "2026-11-27T21:00:00+09:00",
                endAt: "2026-11-27T21:20:00+09:00",
                costWon: 0,
              },
            ],
          },
        }
      : { snapshotId: "boundary-2026-11-27", selected: null };
    ctx.sql
      .prepare("INSERT INTO private_plans(id,owner_id,version,state) VALUES(?,?,1,?)")
      .run(planId, user, JSON.stringify(state));
    return planId;
  }

  async function callRoom<T = Record<string, unknown>>(
    user: string,
    path: string,
    options: { method?: string; body?: unknown } = {},
  ) {
    const method = options.method ?? (options.body !== undefined ? "POST" : "GET");
    const req = new Request("https://api.test/api/" + path, {
      method,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      headers: options.body !== undefined ? { "Content-Type": "application/json" } : {},
    });
    const res =
      (await roomRoutes(req, env, user)) ??
      (await agreementRoutes(req, env, user));
    if (!res) throw new Error("Unmatched route: " + path);
    return { status: res.status, data: (await res.json()) as T };
  }

  return { ...ctx, env, notifyCalls, doFetch, owner, guest, guest2, outsider, seedPlan, callRoom };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("TC-LST & TC-CHT: 동행 모집·신청·승인·채팅 (worker/rooms.ts, 0002_rooms.sql)", () => {
  it("TC-LST-01~23, TC-SEC-05: 모집 공개 범위·만료·재공개·동시승인·차단·경로검증", async () => {
    const h = createRoomHarness();
    try {
      const planId = h.seedPlan(h.owner, true);
      const unselectedPlan = h.seedPlan(h.owner, false);
      const future = new Date(Date.now() + 3600_000).toISOString();

      // TC-LST-03: 남의 일정, 식사 아닌 구간(stroll-meal), 미선택 일정 → 403
      for (const [u, pid, seg] of [
        [h.guest, planId, "meal"],
        [h.owner, planId, "stroll-meal"],
        [h.owner, unselectedPlan, "meal"],
      ] as const) {
        expect(
          await h.callRoom(u, "listings", {
            body: { planId: pid, segmentId: seg, language: "ko", deadline: future, requestId: crypto.randomUUID() },
          }),
        ).toMatchObject({ status: 403, data: { error: "access_denied" } });
      }

      // TC-LST-04: 과거 마감 → 409 closed
      expect(
        await h.callRoom(h.owner, "listings", {
          body: {
            planId,
            segmentId: "meal",
            language: "ko",
            deadline: new Date(Date.now() - 1000).toISOString(),
            requestId: crypto.randomUUID(),
          },
        }),
      ).toMatchObject({ status: 409, data: { error: "closed" } });

      // TC-LST-05: 잘못된 마감 문자열 → 400
      for (const badDeadline of ["tomorrow", "2026-13-01"]) {
        expect(
          (
            await h.callRoom(h.owner, "listings", {
              body: { planId, segmentId: "meal", language: "ko", deadline: badDeadline, requestId: crypto.randomUUID() },
            })
          ).status,
        ).toBe(400);
      }

      // TC-LST-01, 02, 06, 07: 공개 + 비밀정보 미노출 + 같은/다른 requestId 재공개
      const reqId = crypto.randomUUID();
      const pub = await h.callRoom<{ id: string }>(h.owner, "listings", {
        body: { planId, segmentId: "meal", language: "ko", deadline: future, requestId: reqId },
      });
      expect(pub.status).toBe(200);
      const listingId = pub.data.id;
      expect(
        (
          await h.callRoom<{ id: string }>(h.owner, "listings", {
            body: { planId, segmentId: "meal", language: "ko", deadline: future, requestId: reqId },
          })
        ).data.id,
      ).toBe(listingId);
      expect(
        (
          await h.callRoom<{ id: string }>(h.owner, "listings", {
            body: { planId, segmentId: "meal", language: "ko", deadline: future, requestId: crypto.randomUUID() },
          })
        ).data.id,
      ).toBe(listingId);

      // TC-LST-02, 10, TC-SEC-05: 공개 목록에 개인정보·원본 planId·남의 applications 비노출
      const browseGuest = await h.callRoom<Array<Record<string, unknown>>>(h.guest, "listings");
      expect(JSON.stringify(browseGuest.data)).not.toContain("PRIVATE_INPUT_SECRET");
      expect(JSON.stringify(browseGuest.data)).not.toContain("HIDDEN");
      expect(JSON.stringify(browseGuest.data)).not.toContain(planId);
      expect(browseGuest.data[0].applications).toEqual([]);

      // TC-LST-11, 12, 13, 15, 23: 신청·본인신청403·재신청 멱등·없는모집404·비UUID400
      expect((await h.callRoom(h.owner, `listings/${listingId}/applications`, { body: {} })).status).toBe(403);
      expect((await h.callRoom(h.guest, `listings/${crypto.randomUUID()}/applications`, { body: {} })).status).toBe(404);
      expect((await h.callRoom(h.guest, "listings/not-uuid/applications", { body: {} })).status).toBe(400);

      const app1 = await h.callRoom<{ id: string }>(h.guest, `listings/${listingId}/applications`, { body: {} });
      const app1Dup = await h.callRoom<{ id: string }>(h.guest, `listings/${listingId}/applications`, { body: {} });
      expect(app1Dup.data.id).toBe(app1.data.id);
      const app2 = await h.callRoom<{ id: string }>(h.guest2, `listings/${listingId}/applications`, { body: {} });

      const thirdParty = await h.callRoom<Array<{ id: string; applications: string[] }>>(h.outsider, "listings");
      expect(thirdParty.data.find((listing) => listing.id === listingId)?.applications).toEqual([]);
      for (const hidden of [h.guest, h.guest2, app1.data.id, app2.data.id, planId, "PRIVATE_INPUT_SECRET"]) {
        expect(JSON.stringify(thirdParty.data)).not.toContain(hidden);
      }
      expect(app1).toMatchObject({ status: 200, data: { id: expect.any(String) } });
      expect(h.sql.prepare("SELECT count(*) AS n FROM companion_listings").get()).toEqual({ n: 1 });
      expect((await h.callRoom(h.guest, "listings/not-uuid/applications", { body: {} })).data).toEqual({ error: "request_failed" });
      // TC-LST-19: 비소유자 승인 403
      expect((await h.callRoom(h.guest, `applications/${app1.data.id}/approval`, { body: {} })).status).toBe(403);

      // TC-LST-16, 17, 18, 22: 승인 2건 경쟁 → 1개 방, 나머지 409; 같은 신청 재승인 멱등
      const [r1, r2] = await Promise.all([
        h.callRoom<{ roomId: string }>(h.owner, `applications/${app1.data.id}/approval`, { body: {} }),
        h.callRoom<{ roomId: string }>(h.owner, `applications/${app2.data.id}/approval`, { body: {} }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 409]);
      const winningApp = r1.status === 200 ? app1.data.id : app2.data.id;
      const roomId = r1.status === 200 ? r1.data.roomId : r2.data.roomId;
      expect(
        (await h.callRoom<{ roomId: string }>(h.owner, `applications/${winningApp}/approval`, { body: {} })).data.roomId,
      ).toBe(roomId);

      // TC-LST-14 & 14a: 매칭 후 미신청자 신청 → 409, 기존 신청자 재신청 → 200 기존 ID
      expect((await h.callRoom(h.outsider, `listings/${listingId}/applications`, { body: {} })).status).toBe(409);
      const reApply = await h.callRoom<{ id: string }>(h.guest, `listings/${listingId}/applications`, { body: {} });
      expect(reApply.status).toBe(200);
      expect(reApply.data.id).toBe(app1.data.id);

      // TC-LST-08: 매칭된 뒤 같은 구간 재공개 → 새 모집 생성
      const pub2 = await h.callRoom<{ id: string }>(h.owner, "listings", {
        body: { planId, segmentId: "meal", language: "ko", deadline: future, requestId: crypto.randomUUID() },
      });
      expect(pub2.status).toBe(200);
      expect(pub2.data.id).not.toBe(listingId);

      // TC-LST-20: 만료된 모집의 승인 → 409
      const appOnPub2 = await h.callRoom<{ id: string }>(h.outsider, `listings/${pub2.data.id}/applications`, { body: {} });
      h.sql
        .prepare("UPDATE companion_listings SET deadline='2020-01-01T00:00:00.000Z' WHERE id=?")
        .run(pub2.data.id);
      expect((await h.callRoom(h.owner, `applications/${appOnPub2.data.id}/approval`, { body: {} })).status).toBe(409);
    } finally {
      h.close();
    }
  });

  it("TC-CHT-01~22: 메시지 길이·페이징·번역(zh-Hans 포함)·신고·퇴장·차단·알림 분기", async () => {
    const h = createRoomHarness();
    try {
      const planId = h.seedPlan(h.owner, true);
      const future = new Date(Date.now() + 3600_000).toISOString();
      const listing = (
        await h.callRoom<{ id: string }>(h.owner, "listings", {
          body: { planId, segmentId: "meal", language: "ko", deadline: future, requestId: crypto.randomUUID() },
        })
      ).data.id;
      const app = (await h.callRoom<{ id: string }>(h.guest, `listings/${listing}/applications`, { body: {} })).data.id;
      const roomId = (await h.callRoom<{ roomId: string }>(h.owner, `applications/${app}/approval`, { body: {} })).data.roomId;

      // TC-CHT-03: 2000자 허용, 2001자/공백 400, 앞뒤 공백 트림
      const trimmed = await h.callRoom<{ id: string; original: string; seq: number }>(
        h.owner,
        `rooms/${roomId}/messages`,
        { body: { original: "  안녕  ", language: "ko", requestId: crypto.randomUUID() } },
      );
      expect(trimmed.status).toBe(200);
      expect(trimmed.data.original).toBe("안녕");
      expect(
        (
          await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
            body: { original: "가".repeat(2000), language: "ko", requestId: crypto.randomUUID() },
          })
        ).status,
      ).toBe(200);
      for (const bad of ["가".repeat(2001), "   "]) {
        expect(
          (
            await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
              body: { original: bad, language: "ko", requestId: crypto.randomUUID() },
            })
          ).status,
        ).toBe(400);
      }

      // TC-CHT-04: 같은 requestId 재전송 → 같은 메시지, 알림 1회만
      const beforeNotifies = h.notifyCalls.length;
      const dupKey = crypto.randomUUID();
      const m1 = await h.callRoom<{ id: string }>(h.guest, `rooms/${roomId}/messages`, {
        body: { original: "hello", language: "en", requestId: dupKey },
      });
      const m1Again = await h.callRoom<{ id: string }>(h.guest, `rooms/${roomId}/messages`, {
        body: { original: "hello", language: "en", requestId: dupKey },
      });
      expect(m1Again.data.id).toBe(m1.data.id);
      expect(h.notifyCalls.length).toBe(beforeNotifies + 1);

      // TC-CHT-06: after 경계 (-1, abc, 1.5 → 400)
      for (const badAfter of ["-1", "abc", "1.5"]) {
        expect((await h.callRoom(h.owner, `rooms/${roomId}/messages?after=${badAfter}`)).status).toBe(400);
      }

      // TC-CHT-09~13: 번역 저장·동일언어·캐시·실패·zh-Hans 하이픈 키
      const transSpy = vi
        .spyOn(languageInput, "translate")
        .mockResolvedValueOnce({ kind: "translated", original: "안녕", text: "你好" })
        .mockResolvedValueOnce({ kind: "error", original: "안녕", retryable: true });

      // TC-CHT-10: 같은 언어 → 모델 호출 없음
      const sameLang = await h.callRoom<{ text: string }>(
        h.guest,
        `rooms/${roomId}/messages/${trimmed.data.id}/translation`,
        { body: { locale: "ko" } },
      );
      expect(sameLang.data.text).toBe("안녕");
      expect(transSpy).not.toHaveBeenCalled();

      // TC-CHT-13: zh-Hans 하이픈 키 저장 및 TC-CHT-11 캐시 히트
      const zhTrans = await h.callRoom<{ text: string }>(
        h.guest,
        `rooms/${roomId}/messages/${trimmed.data.id}/translation`,
        { body: { locale: "zh-Hans" } },
      );
      expect(zhTrans.status).toBe(200);
      expect(zhTrans.data.text).toBe("你好");
      expect(transSpy).toHaveBeenCalledTimes(1);

      const zhCached = await h.callRoom<{ text: string }>(
        h.guest,
        `rooms/${roomId}/messages/${trimmed.data.id}/translation`,
        { body: { locale: "zh-Hans" } },
      );
      expect(zhCached.data.text).toBe("你好");
      expect(transSpy).toHaveBeenCalledTimes(1);

      // TC-CHT-12: 번역 실패 → 200 {text:null}
      const transFail = await h.callRoom<{ text: string | null }>(
        h.guest,
        `rooms/${roomId}/messages/${trimmed.data.id}/translation`,
        { body: { locale: "ja" } },
      );
      expect(transFail.status).toBe(200);
      expect(transFail.data).toEqual({ text: null });

      // TC-CHT-07: 메시지 101개 페이징 (현재 3개 있으니 98개 추가)
      for (let i = 0; i < 98; i++) {
        await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
          body: { original: `msg-${i}`, language: "ko", requestId: crypto.randomUUID() },
        });
      }
      const p1 = await h.callRoom<{ messages: { seq: number }[] }>(h.owner, `rooms/${roomId}/messages?after=0`);
      expect(p1.data.messages).toHaveLength(100);
      const p2 = await h.callRoom<{ messages: { seq: number }[] }>(h.owner, `rooms/${roomId}/messages?after=100`);
      expect(p2.data.messages).toHaveLength(1);
      expect(p2.data.messages[0].seq).toBe(101);

      // TC-CHT-17, 18, 19, 20, 22: 메서드405, 미참여 신고 403, 신고 길이, 재신고, 퇴장 후 신고, 알림 분기
      expect((await h.callRoom(h.owner, `rooms/${roomId}/leave`, { method: "GET" })).status).toBe(405);
      expect((await h.callRoom(h.outsider, `rooms/${roomId}/report`, { body: { reason: "spam" } })).status).toBe(403);
      expect((await h.callRoom(h.owner, `rooms/${roomId}/report`, { body: { reason: "r".repeat(1001) } })).status).toBe(400);
      expect((await h.callRoom(h.owner, `rooms/${roomId}/report`, { body: { reason: "   " } })).status).toBe(400);

      // 신고는 알림을 보내지 않음
      const notifBeforeReport = h.notifyCalls.length;
      expect((await h.callRoom(h.owner, `rooms/${roomId}/report`, { body: { reason: "r".repeat(1000) } })).status).toBe(200);
      expect(h.notifyCalls.length).toBe(notifBeforeReport);

      // TC-CHT-18: 같은 사유 재신고 created_at 유지 / 다른 사유 갱신
      h.sql
        .prepare("UPDATE room_actions SET created_at='2025-01-01T00:00:00.000Z' WHERE room_id=? AND kind='report'")
        .run(roomId);
      await h.callRoom(h.owner, `rooms/${roomId}/report`, { body: { reason: "r".repeat(1000) } });
      const sameCreated = (
        h.sql.prepare("SELECT created_at FROM room_actions WHERE room_id=? AND kind='report'").get(roomId) as { created_at: string }
      ).created_at;
      expect(sameCreated).toBe("2025-01-01T00:00:00.000Z");

      await h.callRoom(h.owner, `rooms/${roomId}/report`, { body: { reason: "updated reason" } });
      const newCreated = (
        h.sql.prepare("SELECT created_at FROM room_actions WHERE room_id=? AND kind='report'").get(roomId) as { created_at: string }
      ).created_at;
      expect(newCreated).not.toBe("2025-01-01T00:00:00.000Z");

      // TC-CHT-14 & 16 & 20: 나가기는 알림 발송, 이후 메시지 403이지만 나간 뒤 신고는 200
      const notifBeforeLeave = h.notifyCalls.length;
      expect((await h.callRoom(h.guest, `rooms/${roomId}/leave`, { body: {} })).status).toBe(200);
      expect(h.notifyCalls.length).toBe(notifBeforeLeave + 1);
      expect((await h.callRoom(h.owner, `rooms/${roomId}/messages`)).status).toBe(403);
      expect((await h.callRoom(h.guest, `rooms/${roomId}/report`, { body: { reason: "after leave" } })).status).toBe(200);
    } finally {
      h.close();
    }
  });
});

describe("TC-AGR & TC-RT: 채팅 도움·합의 상태 전이 및 실시간 티켓/소켓", () => {
  it("TC-AGR-01~33: 동의·에포크·24건 배치·null 전진·질문카드 409·v1→v2 약속 갱신·경로 검증", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const h = createRoomHarness();
    try {
      const planId = h.seedPlan(h.owner, true);
      const listing = (
        await h.callRoom<{ id: string }>(h.owner, "listings", {
          body: {
            planId,
            segmentId: "meal",
            language: "ko",
            deadline: new Date(Date.now() + 3600_000).toISOString(),
            requestId: crypto.randomUUID(),
          },
        })
      ).data.id;
      const app = (await h.callRoom<{ id: string }>(h.guest, `listings/${listing}/applications`, { body: {} })).data.id;
      const roomId = (await h.callRoom<{ roomId: string }>(h.owner, `applications/${app}/approval`, { body: {} })).data.roomId;

      // TC-AGR-10: enabled가 문자열 "true" → 400 invalid_consent
      expect(
        await h.callRoom(h.owner, `rooms/${roomId}/assistance`, {
          method: "PUT",
          body: { enabled: "true" },
        }),
      ).toMatchObject({ status: 400, data: { error: "invalid_consent" } });

      // TC-AGR-32: 잘못된 버전 경로 → 400 invalid_version
      for (const badVer of ["0", "01", "1234567890", "abc"]) {
        expect(
          await h.callRoom(h.owner, `rooms/${roomId}/proposals/${badVer}/acceptances`, { body: {} }),
        ).toMatchObject({ status: 400, data: { error: "invalid_version" } });
      }

      // 양쪽 켜기 + TC-AGR-09 같은 상태 재설정 시 알림 미발송
      await h.callRoom(h.owner, `rooms/${roomId}/assistance`, { method: "PUT", body: { enabled: true } });
      await h.callRoom(h.guest, `rooms/${roomId}/assistance`, { method: "PUT", body: { enabled: true } });
      const notifBeforeDup = h.notifyCalls.length;
      await h.callRoom(h.owner, `rooms/${roomId}/assistance`, { method: "PUT", body: { enabled: true } });
      expect(h.notifyCalls.length).toBe(notifBeforeDup);

      // TC-AGR-16: 인사(null 결과) → processed 전진, latest 유지
      await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
        body: { original: "안녕하세요", language: "ko", requestId: crypto.randomUUID() },
      });
      const greetingRes = await h.callRoom<{ pending: boolean; proposal: unknown }>(
        h.owner,
        `rooms/${roomId}/proposals`,
        { body: {} },
      );
      expect(greetingRes.data.pending).toBe(false);
      expect(greetingRes.data.proposal).toBeNull();

      // TC-AGR-12: 25개 메시지 → 24개 처리 후 pending:true 유지, 2회차에 완료
      for (let i = 0; i < 25; i++) {
        await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
          body: { original: i === 24 ? "21:00" : "안녕하세요", language: "ko", requestId: crypto.randomUUID() },
        });
      }
      const batch1 = await h.callRoom<{ pending: boolean; proposal: unknown }>(
        h.owner,
        `rooms/${roomId}/proposals`,
        { body: {} },
      );
      expect(batch1.data.pending).toBe(true);
      const batch2 = await h.callRoom<{ pending: boolean; proposal: { version: number } }>(
        h.owner,
        `rooms/${roomId}/proposals`,
        { body: {} },
      );
      expect(batch2.data.pending).toBe(false);
      expect(batch2.data.proposal.version).toBe(1);

      // TC-AGR-20, 21, 25, 26: v1 확정 → v2 제안 → 한쪽 수락 시 v1 유지 → 양쪽 수락 시 v2로 id 유지 갱신
      await h.callRoom(h.owner, `rooms/${roomId}/proposals/1/acceptances`, { body: {} });
      const v1Confirmed = await h.callRoom<{ agreement: { id: string; version: number } }>(
        h.guest,
        `rooms/${roomId}/proposals/1/acceptances`,
        { body: {} },
      );
      expect(v1Confirmed.data.agreement.version).toBe(1);
      const agreementId = v1Confirmed.data.agreement.id;

      await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
        body: { original: "21:15", language: "ko", requestId: crypto.randomUUID() },
      });
      await h.callRoom(h.owner, `rooms/${roomId}/proposals`, { body: {} });
      const oneVoteV2 = await h.callRoom<{ agreement: { id: string; version: number } }>(
        h.owner,
        `rooms/${roomId}/proposals/2/acceptances`,
        { body: {} },
      );
      expect(oneVoteV2.data.agreement.version).toBe(1);
      const bothVoteV2 = await h.callRoom<{ agreement: { id: string; version: number } }>(
        h.guest,
        `rooms/${roomId}/proposals/2/acceptances`,
        { body: {} },
      );
      expect(bothVoteV2.data.agreement).toEqual({
        id: agreementId,
        version: 2,
        card: expect.objectContaining({ time: "2026-11-27T21:15:00+09:00" }),
      });

      // TC-AGR-27: 질문 카드(question 있음) 수락 → 409
      await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
        body: { original: "3시", language: "ko", requestId: crypto.randomUUID() },
      });
      const qProp = await h.callRoom<{ proposal: { version: number; card: { question: string } } }>(
        h.owner,
        `rooms/${roomId}/proposals`,
        { body: {} },
      );
      expect(qProp.data.proposal.card.question).toBe("clarify");
      expect(
        (await h.callRoom(h.owner, `rooms/${roomId}/proposals/${qProp.data.proposal.version}/acceptances`, { body: {} }))
          .status,
      ).toBe(409);

      // TC-AGR-08: 철회 후 재활성화 → 새 epoch, 이전 제안 숨김
      await h.callRoom(h.guest, `rooms/${roomId}/assistance`, { method: "PUT", body: { enabled: false } });
      const reEnabled = await h.callRoom<{ both: boolean; proposal: unknown }>(
        h.guest,
        `rooms/${roomId}/assistance`,
        { method: "PUT", body: { enabled: true } },
      );
      expect(reEnabled.data.both).toBe(true);
      expect(reEnabled.data.proposal).toBeNull();
    } finally {
      h.close();
    }
  });

  it("TC-RT-01~14, TC-SEC-07: 티켓 발급/만료/방불일치/프로토콜오류/ORIGIN/DO실패/소켓종료", async () => {
    const h = createRoomHarness();
    try {
      const planId = h.seedPlan(h.owner, true);
      const listing = (
        await h.callRoom<{ id: string }>(h.owner, "listings", {
          body: {
            planId,
            segmentId: "meal",
            language: "ko",
            deadline: new Date(Date.now() + 3600_000).toISOString(),
            requestId: crypto.randomUUID(),
          },
        })
      ).data.id;
      const app = (await h.callRoom<{ id: string }>(h.guest, `listings/${listing}/applications`, { body: {} })).data.id;
      const roomId = (await h.callRoom<{ roomId: string }>(h.owner, `applications/${app}/approval`, { body: {} })).data.roomId;

      // TC-RT-02: 제3자 티켓 요청 403
      expect(
        (await issueTicket(new Request("https://api.test/api/rooms/" + roomId + "/socket"), h.env, roomId, h.outsider)).status,
      ).toBe(403);

      // TC-RT-01, 13, TC-SEC-07: PUBLIC_REALTIME_ORIGIN 설정/미설정 및 URL 쿼리 미포함
      const issuedAt = Math.floor(Date.now() / 1000);
      const t1 = await issueTicket(
        new Request("https://api.test/api/rooms/" + roomId + "/socket"),
        { ...h.env, PUBLIC_REALTIME_ORIGIN: "https://rt.nightmate.example" },
        roomId,
        h.owner,
      );
      const t1Json = (await t1.json()) as { url: string; ticket: string };
      expect(t1Json.url).toBe(`wss://rt.nightmate.example/api/rooms/${roomId}/socket`);
      expect(t1Json.url).not.toContain(t1Json.ticket);

      const t2 = await issueTicket(
        new Request("http://127.0.0.1:8787/api/rooms/" + roomId + "/socket"),
        h.env,
        roomId,
        h.owner,
      );
      const t2Json = (await t2.json()) as { url: string; ticket: string };
      expect(t2Json.url).toBe(`ws://127.0.0.1:8787/api/rooms/${roomId}/socket`);

      // TC-RT-07: 프로토콜 이름 다름 / 티켓 없음 / Upgrade 없음 → 403
      const badHeaders: Record<string, string>[] = [
        { Upgrade: "websocket", "Sec-WebSocket-Protocol": "wrong, " + t1Json.ticket },
        { Upgrade: "websocket", "Sec-WebSocket-Protocol": "nightmate" },
        { "Sec-WebSocket-Protocol": "nightmate, " + t1Json.ticket },
      ];
      for (const headers of badHeaders) {
        expect(
          (
            await connectRoom(
              new Request("https://api.test/api/rooms/" + roomId + "/socket", { headers }),
              h.env,
              roomId,
            )
          ).status,
        ).toBe(403);
      }

      // TC-RT-06: 다른 방 ID로 티켓 사용 → 403
      expect(
        (
          await connectRoom(
            new Request("https://api.test/api/rooms/" + crypto.randomUUID() + "/socket", {
              headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": "nightmate, " + t1Json.ticket },
            }),
            h.env,
            crypto.randomUUID(),
          )
        ).status,
      ).toBe(403);

      // TC-RT-05 & 14: 만료 티켓 403 + 다음 발급 시 정리
      const issued = h.sql.prepare("SELECT expires_at FROM room_tickets WHERE ticket=?").get(t1Json.ticket)!;
      expect(Number(issued.expires_at) - issuedAt).toBeGreaterThanOrEqual(30);
      expect(Number(issued.expires_at) - issuedAt).toBeLessThanOrEqual(30 + (Math.floor(Date.now() / 1000) - issuedAt));
      h.sql.prepare("UPDATE room_tickets SET expires_at = unixepoch() WHERE ticket=?").run(t1Json.ticket);
      expect(
        (
          await connectRoom(
            new Request("https://api.test/api/rooms/" + roomId + "/socket", {
              headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": "nightmate, " + t1Json.ticket },
            }),
            h.env,
            roomId,
          )
        ).status,
      ).toBe(403);
      await issueTicket(new Request("https://api.test/api/rooms/" + roomId + "/socket"), h.env, roomId, h.owner);
      expect(
        h.sql.prepare("SELECT ticket FROM room_tickets WHERE ticket=?").get(t1Json.ticket),
      ).toBeUndefined();

      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      h.doFetch.mockRejectedValueOnce(Error("notification unavailable"));
      const posted = await h.callRoom(h.owner, `rooms/${roomId}/messages`, {
        body: { requestId: crypto.randomUUID(), language: "ko", original: "안녕하세요" },
      });
      expect(posted.status).toBe(200);
      expect(warning).toHaveBeenCalledWith("Realtime notification unavailable");
      warning.mockRestore();

      // TC-RT-08: 티켓 발급 후 방이 닫힘 → 연결 403
      await h.callRoom(h.guest, `rooms/${roomId}/leave`, { body: {} });
      expect(
        (
          await connectRoom(
            new Request("https://api.test/api/rooms/" + roomId + "/socket", {
              headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": "nightmate, " + t2Json.ticket },
            }),
            h.env,
            roomId,
          )
        ).status,
      ).toBe(403);

      // TC-RT-11: 클라이언트가 소켓으로 메시지 전송 시 1008 Notifications only
      const closeSpy = vi.fn();
      const roomDo = new RoomEvents(
        { getWebSockets: () => [] } as unknown as Parameters<typeof RoomEvents.prototype.fetch>[0] extends never
          ? never
          : ConstructorParameters<typeof RoomEvents>[0],
        h.env,
      );
      roomDo.webSocketMessage({ close: closeSpy } as unknown as WebSocket);
      expect(closeSpy).toHaveBeenCalledWith(1008, "Notifications only");

      // TC-RT-12: Durable Object 호출 실패 시 경고만 남기고 예외 미전파
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const brokenRoomsEnv = {
        ...h.env,
        ROOMS: {
          idFromName: () => ({}),
          get: () => ({ fetch: () => Promise.reject(new Error("DO_DOWN")) }),
        },
      } as unknown as Env;
      await expect(notifyRoom(brokenRoomsEnv, roomId)).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      h.close();
    }
  });
});
it("TC-LST-04/08/09/14/21/22 and TC-CHT-15/20: listing visibility across expiry, matching and blocking", async () => {
  const h = createRoomHarness();
  try {
    const publish = async (user: string, planId: string, minutes: number) => h.callRoom<{ id: string }>(user, "listings", {
      body: { planId, segmentId: "meal", language: "ko", deadline: new Date(Date.now() + minutes * 60_000).toISOString(), requestId: crypto.randomUUID() },
    });
    const apply = (user: string, listing: string) => h.callRoom<{ id: string }>(user, `listings/${listing}/applications`, { body: {} });
    const approve = (user: string, app: string) => h.callRoom<{roomId: string}>(user, `applications/${app}/approval`, { body: {} });
    const browse = async (user: string) => (await h.callRoom<{id: string; status: string}[]>(user, "listings")).data.map(({id,status}) => [id,status]);
    const planId = h.seedPlan(h.owner);
    expect((await publish(h.owner, planId, 0)).status).toBe(409);
    const expired = (await publish(h.owner, planId, 20)).data.id;
    await apply(h.guest, expired);
    h.sql.prepare("UPDATE companion_listings SET deadline='2000-01-01' WHERE id=?").run(expired);
    expect((await apply(h.outsider, expired)).status).toBe(409);
    const matched = (await publish(h.owner, planId, 30)).data.id;
    expect(matched).not.toBe(expired);
    const application = (await apply(h.guest, matched)).data.id;
    const approved = await approve(h.owner, application);
    expect(approved.status).toBe(200);
    const room = approved.data.roomId;
    expect(h.sql.prepare("SELECT count(*) AS n FROM room_members WHERE room_id=?").get(room)).toEqual({ n: 2 });
    expect(h.sql.prepare("SELECT matched FROM companion_listings WHERE id=?").get(matched)).toEqual({ matched: 1 });
    const open = (await publish(h.owner, planId, 10)).data.id;
    expect(await browse(h.guest)).toEqual([[expired,"expired"],[open,"open"],[matched,"matched"]]);
    expect(await browse(h.owner)).toEqual([[expired,"expired"],[open,"open"],[matched,"matched"]]);
    expect(await browse(h.outsider)).toEqual([[open,"open"]]);
    const reverse = (await publish(h.guest, h.seedPlan(h.guest), 15)).data.id;
    const pending = (await apply(h.guest, open)).data.id;
    const reversePending = (await apply(h.owner, reverse)).data.id;
    const before = h.notifyCalls.length;
    expect((await h.callRoom(h.guest, `rooms/${room}/block`, {body:{}})).status).toBe(200);
    expect(h.notifyCalls.length).toBe(before + 1);
    for (const [user, peer, peerListing, ownPending] of [[h.guest,h.owner,open,reversePending],[h.owner,h.guest,reverse,pending]]) {
      expect(h.sql.prepare("SELECT actor FROM blocked_pairs WHERE actor=? AND peer=?").get(user,peer)).toEqual({actor:user});
      expect((await browse(user)).map(row => row[0])).not.toContain(peerListing);
      expect((await approve(user,ownPending)).status).toBe(403);
      expect((await h.callRoom(user,`rooms/${room}/messages`)).status).toBe(403);
      const fresh = (await publish(peer, h.seedPlan(peer), 40)).data.id;
      expect((await apply(user,fresh)).status).toBe(403);
    }
  } finally { h.close(); }
});

it("TC-CHT-01/05/06/08/14 and TC-AGR consent, proposal and decision transitions", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const h = createRoomHarness();
  try {
    const listing = (await h.callRoom<{id:string}>(h.owner,"listings",{body:{
      planId:h.seedPlan(h.owner), segmentId:"meal", language:"ko", deadline:new Date(Date.now()+3600_000).toISOString(), requestId:crypto.randomUUID()
    }})).data.id;
    const app = (await h.callRoom<{id:string}>(h.guest,`listings/${listing}/applications`,{body:{}})).data.id;
    const room = (await h.callRoom<{roomId:string}>(h.owner,`applications/${app}/approval`,{body:{}})).data.roomId;
    const path = `rooms/${room}/`;
    const send = (user: string, original: string) => h.callRoom<{seq:number}>(user,path+"messages",{body:{original,language:"ko",requestId:crypto.randomUUID()}});
    const state = (user: string) => h.callRoom(user,path+"assistance");
    const consent = (user: string, enabled: boolean) => h.callRoom(user,path+"assistance",{method:"PUT",body:{enabled}});
    const process = (user: string) => h.callRoom(user,path+"proposals",{body:{}});
    const decide = (user: string, version: number, action="acceptances") => h.callRoom(user,path+`proposals/${version}/${action}`,{body:{}});
    expect(await h.callRoom(h.owner,"rooms/invalid/assistance")).toMatchObject({status:400,data:{error:"invalid_room"}});
    expect(await h.callRoom(h.owner,path+"assistance",{method:"DELETE"})).toMatchObject({status:405,data:{error:"method_not_allowed"}});
    expect(await h.callRoom(h.owner,path+"proposals")).toMatchObject({status:405,data:{error:"method_not_allowed"}});
    const position = () => h.sql.prepare("SELECT epoch, processed, latest FROM chat_help WHERE room_id=?").get(room);
    expect(await state(h.owner)).toMatchObject({status:200,data:{enabled:false,both:false,pending:false,proposal:null}});
    for (const response of [await state(h.outsider),await consent(h.outsider,true)]) {
      expect(response).toMatchObject({status:403,data:{error:"proposal_request_failed"}});
    }
    await consent(h.owner,true);
    const arrivals = await Promise.all([send(h.owner,"20:00"),send(h.guest,"20:30")]);
    expect(arrivals.map(r=>r.status)).toEqual([200,200]);
    expect(arrivals.map(r=>r.data.seq).sort()).toEqual([1,2]);
    expect(await h.callRoom(h.guest,path+"messages?after=2")).toMatchObject({status:200,data:{
      userId:h.guest,room:{shared_segment:{kind:"meal",placeId:"meal"}},messages:[]
    }});
    expect(await process(h.owner)).toMatchObject({data:{both:false,proposal:null}});
    expect(await consent(h.guest,true)).toMatchObject({data:{both:true,pending:false}});
    expect(position()).toMatchObject({epoch:2,processed:2,latest:0});
    await consent(h.guest,true);
    expect(position()).toMatchObject({epoch:2,processed:2,latest:0});
    await send(h.owner,"9시 이후");
    expect(await state(h.owner)).toMatchObject({data:{pending:true}});
    const concurrent = await Promise.all([process(h.owner),process(h.guest)]);
    expect(concurrent.map(r=>r.status)).toEqual([200,200]);
    expect(h.sql.prepare("SELECT count(*) AS n FROM room_proposals WHERE room_id=?").get(room)).toEqual({n:1});
    const first = await state(h.owner);
    expect(first).toMatchObject({data:{proposal:{version:1,card:{time:"2026-11-27T21:00:00+09:00",lowerBound:true}}}});
    for (let i=0;i<24;i++) await send(h.owner,"안녕하세요");
    expect(await process(h.owner)).toMatchObject({data:{proposal:first.data.proposal,pending:false}});
    expect(position()).toMatchObject({processed:27,latest:1});
    expect(await decide(h.owner,1)).toMatchObject({data:{proposal:{accepted:true,votes:1},agreement:null}});
    await send(h.guest,"21:30");
    expect(await decide(h.guest,1)).toMatchObject({status:409});
    expect(await process(h.guest)).toMatchObject({data:{proposal:{version:2,card:{previousTime:"2026-11-27T21:00:00+09:00"}}}});
    expect(await decide(h.guest,1)).toMatchObject({status:409,data:{conflict:true,proposal:{version:2}}});
    await Promise.all([decide(h.owner,2),decide(h.guest,2)]);
    expect(h.sql.prepare("SELECT count(*) AS n FROM proposal_votes WHERE room_id=? AND version=2").get(room)).toEqual({n:2});
    expect(h.sql.prepare("SELECT count(*) AS n FROM shared_agreements WHERE room_id=?").get(room)).toEqual({n:1});
    expect(await decide(h.owner,2,"rejections")).toMatchObject({status:409,data:{agreement:{version:2}}});
    await send(h.owner,"21:40");
    await process(h.owner);
    expect(await decide(h.owner,3,"rejections")).toMatchObject({status:200,data:{proposal:{rejected:true}}});
    expect((await decide(h.guest,3)).status).toBe(409);
    await send(h.owner,"21:40");
    expect(await process(h.guest)).toMatchObject({data:{proposal:{version:4,rejected:false}}});
    await consent(h.owner,false);
    await send(h.guest,"21:50");
    expect(await process(h.guest)).toMatchObject({data:{both:false,proposal:null,pending:false}});
    await consent(h.owner,true);
    expect(position()).toMatchObject({epoch:4});
    expect(await state(h.owner)).toMatchObject({data:{proposal:null}});
    await h.callRoom(h.guest,path+"leave",{body:{}});
    expect((await decide(h.owner,4)).status).toBe(403);
    for (const user of [h.owner,h.guest]) {
      expect((await h.callRoom(user,path+"messages")).status).toBe(403);
      expect((await send(user,"안녕")).status).toBe(403);
    }
  } finally { h.close(); }
});
