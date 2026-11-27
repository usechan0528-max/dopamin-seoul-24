import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../legacy/src/app/api/transcribe/route";
import {
  interpret,
  toPlanRequest,
  translate,
} from "../../src/services/language-input";
import { plan as calculate } from "../../src/lib/itinerary-engine";
import { fixture } from "../../data/seoul/fixtures/boundary";
import {
  locales,
  translate as label,
} from "../../src/components/traveler/labels";
import * as auth from "../legacy/src/services/supabase";
import type { LanguageLocale } from "../../src/types/language";

const context = {
  seoulDate: "2026-12-19",
  places: [
    { id: "ss", names: ["성수", "Seongsu", "聖水", "圣水"] },
    { id: "js", names: ["잠실", "Jamsil", "蚕室", "蠶室"] },
  ],
};
const plan = {
  kind: "plan",
  originId: "ss",
  destinationId: "js",
  budgetWon: 20000,
  start: { date: "2026-12-19", minMinute: 1260, maxMinute: null },
  arriveBy: { date: "2026-12-20", minute: 30 },
  preferences: ["meal"],
};
const inputs: [LanguageLocale, string][] = [
  ["ko", "21시 이후 성수 출발, 식사 2만원, 다음날 00:30까지 잠실"],
  [
    "en",
    "Leave Seongsu after 9pm, dinner for 20,000 won, reach Jamsil by 00:30 tomorrow",
  ],
  ["ja", "21時以降に聖水を出発、食事は2万ウォン、翌日0時30分までに蚕室へ"],
  ["zh-Hans", "21点以后从圣水出发，餐费2万韩元，次日0:30前到蚕室"],
  ["zh-Hant", "21點以後從聖水出發，餐費2萬韓元，次日0:30前到蠶室"],
];
function model(value: unknown) {
  vi.stubEnv("GEMINI_API_KEY", "fixture-key");
  vi.stubEnv("NIGHTMATE_LANGUAGE_MODEL", "fixture-model");
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: { parts: [{ text: JSON.stringify(value) }] },
        },
      ],
    }),
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("language input", () => {
  it("rejects an unauthenticated audio upload before calling the provider", async () => {
    const fetch = model({ text: "음성" });
    const response = await POST(
      new Request("https://example.test/api/transcribe", { method: "POST" }),
    );
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(locales)(
    "supports the traveler example and meal actions in %s without a model",
    async (locale) => {
      vi.stubEnv("GEMINI_API_KEY", "");
      const ctx = {
        ...context,
        locale,
        selectedMealId: "meal",
        places: [...context.places, { id: "meal", names: ["식당"] }],
      };
      const result = await interpret(label(locale, "example"), ctx);
      expect(result).toMatchObject({
        kind: "plan",
        originId: "ss",
        destinationId: "js",
        budgetWon: 20000,
        preferences: ["meal", "walk"],
        start: { minMinute: 1335, maxMinute: 1335 },
        arriveBy: { date: "2026-12-20", minute: 15 },
      });
      expect(
        await interpret(label(locale, "lock"), { ...ctx, mode: "change" }),
      ).toEqual({
        kind: "change",
        change: { lockedPlaceIds: ["meal"] },
      });
      expect(
        await interpret(label(locale, "extend"), { ...ctx, mode: "change" }),
      ).toEqual({
        kind: "change",
        change: { extendMealMinutes: 30 },
      });
      expect(
        await interpret(
          label(locale, "lock") + ". " + label(locale, "extend"),
          { ...ctx, mode: "change" },
        ),
      ).toEqual({
        kind: "change",
        change: { lockedPlaceIds: ["meal"], extendMealMinutes: 30 },
      });
    },
  );
  it.each(inputs)(
    "computes the same two candidates from the fixed %s request offline",
    async (locale, text) => {
      vi.stubEnv("GEMINI_API_KEY", "");
      const result = await interpret(text, {
        ...context,
        locale,
        seoulDate: fixture.asOf,
        places: [
          { ...context.places[0], id: "seongsu" },
          { ...context.places[1], id: "jamsil" },
        ],
      });
      expect(result.kind).toBe("plan");
      if (result.kind !== "plan") throw Error("expected plan");
      expect(result.start).toEqual({
        date: fixture.asOf,
        minMinute: 1260,
        maxMinute: null,
      });
      expect(result).toMatchObject({
        originId: "seongsu",
        destinationId: "jamsil",
        budgetWon: 20000,
        arriveBy: { date: "2026-11-28", minute: 30 },
      });
      const candidates = calculate(toPlanRequest(result), fixture).candidates;
      expect(candidates.map((candidate) => candidate.id)).toEqual(["dinner", "stroll"]);
      expect(
        candidates.map((c) => [
          c.request.destinationId,
          c.totalCostWon,
          c.arrivalAt,
        ]),
      ).toEqual([
        ["jamsil", 13550, "2026-11-28T00:02:00+09:00"],
        ["jamsil", 11050, "2026-11-28T00:02:00+09:00"],
      ]);
    },
  );
  it("keeps audio failure recoverable and rejects empty files without submitting", async () => {
    vi.spyOn(auth, "getRequestSupabase").mockResolvedValue({
      user: { id: "test" },
    } as Awaited<ReturnType<typeof auth.getRequestSupabase>>);
    const fetch = model({ text: "" });
    const send = (bytes: string) => {
      const data = new FormData();
      data.set("locale", "ko");
      data.set("audio", new Blob([bytes], { type: "audio/wav" }), "test.wav");
      return POST(
        new Request("https://example.test/api/transcribe", {
          method: "POST",
          body: data,
        }),
      );
    };
    const empty = await send("");
    expect(empty.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    const silence = await send("silent fixture");
    expect(silence.status).toBe(422);
    expect(await silence.json()).toEqual({
      error: "empty_transcription",
      retryable: true,
    });
  });
  it.each(inputs)(
    "passes %s original text and returns identical validated conditions",
    async (locale, text) => {
      const fetch = model(plan);
      expect(await interpret(text, { ...context, locale })).toEqual(plan);
      expect(fetch.mock.calls[0][1]?.body).toContain(text);
    },
  );
  it.each([
    { ...plan, destinationId: "invented" },
    { ...plan, budgetWon: 1.5 },
    { ...plan, arriveBy: { date: "2026-02-30", minute: 90 } },
  ])("rejects invalid conditions", async (value) => {
    model(value);
    expect(
      (await interpret("성수에서 출발", { ...context, locale: "ko" })).kind,
    ).toBe("clarification");
  });
  it("returns a single clarification for an ambiguous place", async () => {
    const answer = { kind: "clarification", question: "어느 출구인가요?" };
    model(answer);
    expect(
      await interpret("역에서 출발", { ...context, locale: "ko" }),
    ).toEqual(answer);
  });
  it("keeps an ambiguous departure as a question even if the model guesses an existing ID", async () => {
    model(plan);
    const places = [...context.places, { id: "ss-alt", names: ["성수"] }];
    expect(
      (await interpret(inputs[0][1], { ...context, locale: "ko", places }))
        .kind,
    ).toBe("clarification");
  });
  it("keeps a Korean nighttime lower bound when the speaker uses a 12-hour clock", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(
      await interpret(inputs[0][1].replace("21시", "밤 9시"), {
        ...context,
        locale: "ko",
      }),
    ).toMatchObject({
      kind: "plan",
      start: { minMinute: 1260, maxMinute: null },
    });
  });
  it("keeps submitted text available after an interpretation outage", async () => {
    model({}).mockRejectedValue(new Error("offline"));
    expect(await interpret("원문", { ...context, locale: "ko" })).toEqual({
      kind: "error",
      original: "원문",
      retryable: true,
    });
  });
  it.each(inputs)(
    "falls back to the offline %s interpretation when the model is unavailable",
    async (locale, text) => {
      model({}).mockRejectedValue(new Error("offline"));
      expect(await interpret(text, { ...context, locale })).toEqual(plan);
    },
  );
  it("falls back to the offline interpretation when the model output is invalid", async () => {
    model({ ...plan, destinationId: "invented" });
    expect(await interpret(inputs[1][1], { ...context, locale: "en" })).toEqual(
      plan,
    );
  });
  it("falls back to an offline change when the model is unavailable", async () => {
    model({}).mockRejectedValue(new Error("offline"));
    expect(
      await interpret("식당 고정. 식사 30분 연장", {
        ...context,
        locale: "ko",
        mode: "change",
        selectedMealId: "ss",
      }),
    ).toEqual({
      kind: "change",
      change: { lockedPlaceIds: ["ss"], extendMealMinutes: 30 },
    });
  });
  it("offers the editable example for unsupported free text without a provider", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(
      await interpret("somewhere nice tonight", { ...context, locale: "en" }),
    ).toMatchObject({
      kind: "clarification",
      question: expect.stringContaining("example"),
    });
  });
  it("asks about a shared alias in free text even when the provider chooses one ID", async () => {
    model(plan);
    const places = [...context.places, { id: "ss-2", names: ["성수"] }];
    expect(
      (
        await interpret("성수 근처부터 시작하고 싶어요", {
          ...context,
          locale: "ko",
          places,
        })
      ).kind,
    ).toBe("clarification");
  });
  it("asks again if a change references an unknown place", async () => {
    model({ kind: "change", change: { lockedPlaceIds: ["missing"] } });
    expect(
      (
        await interpret("식당 고정", {
          ...context,
          locale: "ko",
          mode: "change",
        })
      ).kind,
    ).toBe("clarification");
  });
  it("preserves original text on translation failure", async () => {
    model({}).mockRejectedValue(new Error("offline"));
    expect(await translate("原文", "ko")).toEqual({
      kind: "error",
      original: "原文",
      retryable: true,
    });
  });
  it("returns editable transcription without submitting a plan", async () => {
    vi.spyOn(auth, "getRequestSupabase").mockResolvedValue({
      user: { id: "test" },
    } as Awaited<ReturnType<typeof auth.getRequestSupabase>>);
    const fetch = model({ text: "성수" });
    const data = new FormData();
    data.set("locale", "ko");
    data.set(
      "audio",
      new Blob(["fixture"], { type: "audio/wav" }),
      "fixture.wav",
    );
    const response = await POST(
      new Request("https://example.test/api/transcribe", {
        method: "POST",
        body: data,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "성수" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

it.each(locales)("asks specifically for an omitted deadline in %s", async (locale) => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const text = label(locale, "example").replace("00:15", "");
  const result = await interpret(text, { ...context, locale });
  expect(result.kind).toBe("clarification");
  if (result.kind === "clarification") {
    expect(result.question).toMatch(/몇 시까지|When must|何時まで|最晚/);
  }
});
it("places explicit late-night midnight on the next Seoul date", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const result = await interpret(inputs[0][1].replace("21시", "밤 12시"), { ...context, locale: "ko" });
  expect(result).toMatchObject({
    kind: "plan", start: { date: "2026-12-20", minMinute: 0, maxMinute: null },
    arriveBy: { date: "2026-12-20", minute: 30 },
  });
});