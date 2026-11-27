import { afterEach, expect, it, vi } from "vitest";
import {
  generateProposal,
  type AssistanceJob,
} from "@/services/chat-assistance";

const job: AssistanceJob = {
  after: 0,
  through: 1,
  epoch: 2,
  sharedVersion: 1,
  previous: null,
  messages: [],
  segment: {
    id: "s",
    kind: "meal",
    placeId: "meal",
    costWon: 12000,
    startAt: "2026-11-27T20:30:00+09:00",
    endAt: "2026-11-27T21:00:00+09:00",
  },
};
function batch(...text: string[]): AssistanceJob {
  return {
    ...job,
    messages: text.map((original, i) => ({
      id: String(i),
      original,
      sender: String(i),
      language: "en",
      seq: i + 1,
    })),
  };
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("greetings and ordinary chat preserve an existing acceptance", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const previous = await generateProposal(batch("after 20:40"));
  expect(previous?.lowerBound).toBe(true);
  for (const text of ["hello", "on my way", "after 20:40"]) {
    expect(await generateProposal({ ...batch(text), previous })).toBeNull();
  }
});
it("rechecks last orders and retains the proposed time separately from a lower bound", async () => {
  const previous = await generateProposal(batch("20:40 이후"));
  const changed = await generateProposal({ ...batch("21:00以後"), previous });
  expect(changed).toMatchObject({
    previousTime: previous?.time,
    time: "2026-11-27T21:00:00+09:00",
    lowerBound: true,
    question: null,
  });
  expect(
    await generateProposal({ ...batch("23:10 이후"), previous: changed }),
  ).toMatchObject({ question: "lastOrder" });
});
it("conflicting explicit times ask for clarification, and midnight uses the following Seoul date", async () => {
  expect(await generateProposal(batch("9시 이후"))).toMatchObject({
    time: "2026-11-27T21:00:00+09:00", lowerBound: true
  });
  expect(await generateProposal(batch("20:40", "21:00"))).toMatchObject({
    question: "clarify",
  });
  expect(await generateProposal(batch("00:30 이후"))).toMatchObject({
    time: "2026-11-28T00:30:00+09:00",
  });
});
it("reopens an explicitly reproposed rejected card and handles failed model output", async () => {
  const previous = await generateProposal(batch("21:00"));
  expect(
    await generateProposal({ ...batch("21:00"), previous, rejected: true }),
  ).not.toBeNull();
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("NIGHTMATE_LANGUAGE_MODEL", "fixture");
  vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("offline"));
  expect(
    await generateProposal(batch("Can we meet at another restaurant?")),
  ).toMatchObject({ question: "clarify" });
});
