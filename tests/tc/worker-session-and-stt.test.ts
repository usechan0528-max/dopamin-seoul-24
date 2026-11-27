import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ai, DurableObjectNamespace, RateLimit } from "@cloudflare/workers-types";
import worker from "../../worker/index";
import type { Env } from "../../worker/env";
import { openAnonymousSession, sessionUser } from "../../worker/session";
import { transcribeRequest } from "../../worker/transcribe";
import { createTestD1 } from "./sqlite-d1";

function memoryLimiter(max: number): RateLimit & { keys: string[] } {
  const counts = new Map<string, number>();
  const keys: string[] = [];
  return {
    keys,
    limit: async ({ key }: { key: string }) => {
      keys.push(key);
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { success: next <= max };
    },
  };
}

function makeEnv(
  db: Env["DB"],
  overrides: Partial<Env> = {},
): Env {
  return {
    DB: db,
    AI: { run: vi.fn().mockResolvedValue({ text: "성수에서 식사" }) } as unknown as Ai,
    ROOMS: {
      idFromName: vi.fn(() => ({ toString: () => "room-id" })),
      get: vi.fn(() => ({ fetch: vi.fn().mockResolvedValue(new Response(null, { status: 204 })) })),
    } as unknown as DurableObjectNamespace,
    SESSION_LIMIT: memoryLimiter(30),
    SPEECH_LIMIT: memoryLimiter(6),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("TC-SES & TC-SEC: 익명 세션, 공통 라우팅, 보안 점검", () => {
  it("TC-SES-01~05, TC-SEC-03~04: 세션 생성·재사용·Secure 분기·속도제한·SHA-256 저장·Cache-Control", async () => {
    const { db, sql, close } = createTestD1();
    try {
      const limiter = memoryLimiter(30);
      const httpsReq = new Request("https://nightmate.example/api/session", {
        method: "POST",
        headers: { "CF-Connecting-IP": "1.2.3.4" },
      });
      const first = await openAnonymousSession(httpsReq, db, limiter);
      expect(first.status).toBe(200);
      expect(first.headers.get("Cache-Control")).toBe("private, no-store");
      const setCookie = first.headers.get("Set-Cookie")!;
      expect(setCookie).toMatch(
        /^nm_session=[a-f0-9]{64}; Path=\/api; HttpOnly; SameSite=Lax; Max-Age=31536000; Secure$/,
      );
      const { id } = (await first.json()) as { id: string };
      const rawToken = setCookie.slice("nm_session=".length, "nm_session=".length + 64);

      // TC-SEC-03: DB에는 원문이 아닌 SHA-256 해시만 저장
      const row = sql
        .prepare("SELECT token_hash, user_id FROM sessions WHERE user_id=?")
        .get(id) as { token_hash: string; user_id: string };
      expect(row.token_hash).not.toBe(rawToken);
      expect(row.token_hash).toBe(
        createHash("sha256").update(rawToken).digest("hex"),
      );

      // TC-SES-02: 유효 쿠키 재호출 → 같은 id, Set-Cookie 없음, 행 추가 없음
      const second = await openAnonymousSession(
        new Request("https://nightmate.example/api/session", {
          method: "POST",
          headers: { Cookie: `nm_session=${rawToken}` },
        }),
        db,
        limiter,
      );
      expect(second.headers.get("Set-Cookie")).toBeNull();
      expect(await second.json()).toEqual({ id });
      expect((sql.prepare("SELECT count(*) AS c FROM sessions").get() as { c: number }).c).toBe(1);

      // TC-SES-03: http 요청에는 ; Secure 미부착
      const httpRes = await openAnonymousSession(
        new Request("http://127.0.0.1:8787/api/session", { method: "POST" }),
        db,
        limiter,
      );
      expect(httpRes.headers.get("Set-Cookie")).not.toContain("Secure");
      // TC-SES-05: CF-Connecting-IP 없으면 local 키 사용
      expect(limiter.keys.at(-1)).toBe("local");

      // TC-SES-04: 같은 IP에서 31번째 생성 → 429 too_many_sessions
      const ipLimiter = memoryLimiter(30);
      for (let i = 0; i < 30; i++) {
        const res = await openAnonymousSession(
          new Request("https://nightmate.example/api/session", {
            method: "POST",
            headers: { "CF-Connecting-IP": "9.9.9.9" },
          }),
          db,
          ipLimiter,
        );
        expect(res.status).toBe(200);
      }
      const blocked = await openAnonymousSession(
        new Request("https://nightmate.example/api/session", {
          method: "POST",
          headers: { "CF-Connecting-IP": "9.9.9.9" },
        }),
        db,
        ipLimiter,
      );
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("Retry-After")).toBe("60");
      expect(await blocked.json()).toEqual({ code: "too_many_sessions" });
    } finally {
      close();
    }
  });

  it("TC-SES-06~10: 쿠키 형식·만료 경계·미존재 토큰·다중 쿠키 헤더", async () => {
    const { db, sql, close } = createTestD1();
    try {
      const env = makeEnv(db);
      const planId = crypto.randomUUID();

      // TC-SES-06: 쿠키 없음 → 401
      const noCookie = await worker.fetch(
        new Request(`https://nightmate.example/api/plans/${planId}`),
        env,
      );
      expect(noCookie.status).toBe(401);
      expect(await noCookie.json()).toEqual({ code: "authentication_required" });

      // TC-SES-07: 63자, 65자, 대문자, 비hex 모두 401
      for (const bad of [
        "a".repeat(63),
        "a".repeat(65),
        "A".repeat(64),
        "g".repeat(64),
      ]) {
        const res = await worker.fetch(
          new Request(`https://nightmate.example/api/plans/${planId}`, {
            headers: { Cookie: `nm_session=${bad}` },
          }),
          env,
        );
        expect(res.status).toBe(401);
      }

      // TC-SES-09: 형식은 맞지만 DB에 없음 → 401
      expect(
        await sessionUser(
          new Request("https://nightmate.example/api/plans/" + planId, {
            headers: { Cookie: `nm_session=${"f".repeat(64)}` },
          }),
          db,
        ),
      ).toBeNull();

      // TC-SES-10: 쿠키 헤더 중간 위치 인식
      const opened = await openAnonymousSession(
        new Request("https://nightmate.example/api/session", { method: "POST" }),
        db,
      );
      const { id } = (await opened.json()) as { id: string };
      const token = opened.headers.get("Set-Cookie")!.slice(11, 75);
      expect(
        await sessionUser(
          new Request("https://nightmate.example/api/plans/" + planId, {
            headers: { Cookie: `other=1; nm_session=${token}; x=2` },
          }),
          db,
        ),
      ).toBe(id);

      // TC-SES-08: expires_at == unixepoch() 및 1초 경과 모두 401
      sql
        .prepare("UPDATE sessions SET expires_at = unixepoch() WHERE user_id=?")
        .run(id);
      expect(
        await sessionUser(
          new Request("https://nightmate.example/api/plans/" + planId, {
            headers: { Cookie: `nm_session=${token}` },
          }),
          db,
        ),
      ).toBeNull();

      sql
        .prepare("UPDATE sessions SET expires_at = unixepoch() - 1 WHERE user_id=?")
        .run(id);
      expect(
        await sessionUser(
          new Request("https://nightmate.example/api/plans/" + planId, {
            headers: { Cookie: `nm_session=${token}` },
          }),
          db,
        ),
      ).toBeNull();
    } finally {
      close();
    }
  });

  it("TC-SES-11~16: Sec-Fetch-Site CSRF 방어, health, 404, 예외 503, Cache-Control", async () => {
    const { db, close } = createTestD1();
    try {
      const env = makeEnv(db);

      // TC-SES-11: cross-site POST/PUT → 403 (세션 확인 전)
      for (const method of ["POST", "PUT"]) {
        const res = await worker.fetch(
          new Request("https://nightmate.example/api/session", {
            method,
            headers: { "Sec-Fetch-Site": "cross-site" },
          }),
          env,
        );
        expect(res.status).toBe(403);
        expect(await res.json()).toEqual({ code: "forbidden" });
      }

      // TC-SES-12: cross-site GET / same-site POST / same-origin POST / 헤더 없음 POST 허용
      expect(
        (
          await worker.fetch(
            new Request("https://nightmate.example/api/health", {
              headers: { "Sec-Fetch-Site": "cross-site" },
            }),
            env,
          )
        ).status,
      ).toBe(200);
      for (const site of ["same-site", "same-origin", undefined]) {
        const headers: Record<string, string> = {};
        if (site) headers["Sec-Fetch-Site"] = site;
        const res = await worker.fetch(
          new Request("https://nightmate.example/api/session", {
            method: "POST",
            headers,
          }),
          env,
        );
        expect(res.status).toBe(200);
      }

      // TC-SES-13: GET /api/health
      const health = await worker.fetch(
        new Request("https://nightmate.example/api/health"),
        env,
      );
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true });
      expect(health.headers.get("Cache-Control")).toBe("private, no-store");

      // TC-SES-14: 존재하지 않는 경로 → 404 not_found
      const sessionRes = await worker.fetch(
        new Request("https://nightmate.example/api/session", { method: "POST" }),
        env,
      );
      const cookie = sessionRes.headers.get("Set-Cookie")!.split(";")[0];
      const missing = await worker.fetch(
        new Request("https://nightmate.example/api/does-not-exist", {
          headers: { Cookie: cookie },
        }),
        env,
      );
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ code: "not_found" });

      // TC-SES-15: 하위 DB 장애 예외 → 503 service_unavailable
      const brokenEnv = makeEnv({
        prepare: () => {
          throw new Error("D1_DOWN");
        },
      } as unknown as Env["DB"]);
      const failed = await worker.fetch(
        new Request("https://nightmate.example/api/session", { method: "POST" }),
        brokenEnv,
      );
      expect(failed.status).toBe(503);
      expect(failed.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await failed.json()).toEqual({ code: "service_unavailable" });
    } finally {
      close();
    }
  });

  it("TC-SES-17~18: anonymous-session.ts의 navigator.locks 직렬화 및 미지원·재시도 폴백", async () => {
    let lockCalls = 0;
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "u1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("navigator", {
      locks: {
        request: async (_name: string, cb: () => Promise<void>) => {
          lockCalls++;
          await cb();
        },
      },
    });
    const mod1 = await import("@/lib/anonymous-session");
    await Promise.all([
      mod1.ensureAnonymousSession(),
      mod1.ensureAnonymousSession(),
    ]);
    expect(lockCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // TC-SES-18: navigator.locks 미지원 + 첫 호출 실패 후 재시도 성공
    vi.resetModules();
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("err", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "u2" }), { status: 200 }));
    vi.stubGlobal("fetch", retryFetch);
    vi.stubGlobal("navigator", {});
    const mod2 = await import("@/lib/anonymous-session");
    await expect(mod2.ensureAnonymousSession()).rejects.toThrow(
      "Anonymous session unavailable",
    );
    await expect(mod2.ensureAnonymousSession()).resolves.toBeUndefined();
    expect(retryFetch).toHaveBeenCalledTimes(2);
  });
});

describe("TC-STT: 음성 전사 API (worker/transcribe.ts)", () => {
  function formReq(
    audio: Blob | null,
    locale: string | null = "ko",
    extraHeaders: Record<string, string> = {},
  ) {
    const form = new FormData();
    if (audio) form.set("audio", audio, "speech.webm");
    if (locale !== null) form.set("locale", locale);
    return new Request("https://nightmate.example/api/transcribe", {
      method: "POST",
      body: form,
      headers: extraHeaders,
    });
  }

  it("TC-STT-01~11: 정상 전사, 401, 413(헤더/스트림), 400, 429, 검증 우선, zh-Hant, 422, 503", async () => {
    const { db, close } = createTestD1();
    try {
      // TC-STT-02: 세션 없음 → 401 (AI 호출 없음)
      const aiRun = vi.fn().mockResolvedValue({ text: "서울에서 저녁" });
      const env = makeEnv(db, { AI: { run: aiRun } as unknown as Ai });
      const unauth = await worker.fetch(
        formReq(new Blob(["abc"], { type: "audio/webm" }), "ko"),
        env,
      );
      expect(unauth.status).toBe(401);
      expect(aiRun).not.toHaveBeenCalled();

      // TC-STT-01: 정상 multipart (ko)
      const limiter = memoryLimiter(6);
      const ok = await transcribeRequest(
        formReq(new Blob(["hello"], { type: "audio/webm" }), "ko"),
        "u1",
        limiter,
        { run: aiRun } as unknown as Ai,
      );
      expect(ok.status).toBe(200);
      expect(ok.headers.get("Cache-Control")).toBe("no-store");
      expect(await ok.json()).toEqual({ text: "서울에서 저녁" });
      expect(aiRun).toHaveBeenCalledWith(
        "@cf/openai/whisper-large-v3-turbo",
        expect.objectContaining({ language: "ko", task: "transcribe", vad_filter: true }),
      );

      // TC-STT-03: Content-Length 한도 초과 → 413
      const overHeader = await transcribeRequest(
        new Request("https://nightmate.example/api/transcribe", {
          method: "POST",
          headers: {
            "Content-Type": "multipart/form-data; boundary=x",
            "Content-Length": String(9 * 1024 * 1024),
          },
          body: "x",
        }),
        "u1",
        limiter,
        { run: aiRun } as unknown as Ai,
      );
      expect(overHeader.status).toBe(413);
      expect(await overHeader.json()).toEqual({
        error: "audio_too_large",
        retryable: false,
      });

      // TC-STT-04: Content-Length 없이 스트림이 8MiB+64KiB 초과 → 413
      const bigChunk = new Uint8Array(4 * 1024 * 1024);
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bigChunk);
          c.enqueue(bigChunk);
          c.enqueue(new Uint8Array(70 * 1024));
          c.close();
        },
      });
      const overStream = await transcribeRequest(
        new Request("https://nightmate.example/api/transcribe", {
          method: "POST",
          headers: { "Content-Type": "multipart/form-data; boundary=abc" },
          body: stream,
          // @ts-expect-error Node fetch duplex option
          duplex: "half",
        }),
        "u1",
        limiter,
        { run: aiRun } as unknown as Ai,
      );
      expect(overStream.status).toBe(413);

      // TC-STT-05~06 & TC-STT-08: JSON/빈 본문/audio 누락/locale=fr → 400 (제한 횟수 미소모!)
      const strictLimiter = memoryLimiter(1);
      for (const badReq of [
        new Request("https://nightmate.example/api/transcribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
        new Request("https://nightmate.example/api/transcribe", { method: "POST" }),
        formReq(null, "ko"),
        formReq(new Blob(["a"], { type: "audio/webm" }), "fr"),
      ]) {
        const res = await transcribeRequest(
          badReq,
          "u-strict",
          strictLimiter,
          { run: aiRun } as unknown as Ai,
        );
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: "invalid_audio_input", retryable: false });
      }
      expect(strictLimiter.keys).toHaveLength(0);

      // TC-STT-09: zh-Hant → language: "zh"
      const zhRun = vi.fn().mockResolvedValue({ text: "去首爾" });
      const zhRes = await transcribeRequest(
        formReq(new Blob(["audio"], { type: "audio/webm" }), "zh-Hant"),
        "u-zh",
        memoryLimiter(6),
        { run: zhRun } as unknown as Ai,
      );
      expect(zhRes.status).toBe(200);
      expect(zhRun).toHaveBeenCalledWith(
        "@cf/openai/whisper-large-v3-turbo",
        expect.objectContaining({ language: "zh" }),
      );

      // TC-STT-07: 같은 사용자 1분에 7회 → 7번째 429
      const lim6 = memoryLimiter(6);
      for (let i = 0; i < 6; i++) {
        expect(
          (
            await transcribeRequest(
              formReq(new Blob(["a"], { type: "audio/webm" }), "ko"),
              "u-rate",
              lim6,
              { run: aiRun } as unknown as Ai,
            )
          ).status,
        ).toBe(200);
      }
      const seventh = await transcribeRequest(
        formReq(new Blob(["a"], { type: "audio/webm" }), "ko"),
        "u-rate",
        lim6,
        { run: aiRun } as unknown as Ai,
      );
      expect(seventh.status).toBe(429);
      expect(seventh.headers.get("Retry-After")).toBe("60");
      expect(await seventh.json()).toEqual({
        error: "too_many_requests",
        retryable: true,
      });

      // TC-STT-10: 무음 → 422 empty_transcription
      const silent = await transcribeRequest(
        formReq(new Blob(["a"], { type: "audio/webm" }), "ko"),
        "u-silent",
        memoryLimiter(6),
        { run: vi.fn().mockResolvedValue({ text: "   " }) } as unknown as Ai,
      );
      expect(silent.status).toBe(422);
      expect(await silent.json()).toEqual({
        error: "empty_transcription",
        retryable: true,
      });

      // TC-STT-11: AI 바인딩 예외 → 503 transcription_failed
      const boom = await transcribeRequest(
        formReq(new Blob(["a"], { type: "audio/webm" }), "ko"),
        "u-boom",
        memoryLimiter(6),
        { run: vi.fn().mockRejectedValue(new Error("AI_ERR")) } as unknown as Ai,
      );
      expect(boom.status).toBe(503);
      expect(await boom.json()).toEqual({
        error: "transcription_failed",
        retryable: true,
      });
    } finally {
      close();
    }
  });
});
