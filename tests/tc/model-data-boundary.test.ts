import { planRoutes } from "../../worker/plans";
import type { Env } from "../../worker/env";
import { createTestD1 } from "./sqlite-d1";
import { afterEach, expect, it, vi } from "vitest";
import { generateProposal, type AssistanceJob } from "../../src/services/chat-assistance";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("TC-SEC-06: records exactly which job data is sent to the proposal provider", async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-only");
  vi.stubEnv("NIGHTMATE_LANGUAGE_MODEL", "fixture");
  const fetchStub = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify({ placeId: "Demo restaurant B" }) }] } }],
  }));
  vi.stubGlobal("fetch", fetchStub);
  const job: AssistanceJob = {
    epoch: 7, after: 0, through: 1, sharedVersion: 2, previous: null,
    segment: { id: "shared", kind: "meal", placeId: "meal", costWon: 12000,
      startAt: "2026-11-27T20:30:00+09:00", endAt: "2026-11-27T21:00:00+09:00" },
    messages: [{ sender: crypto.randomUUID(), id: "m", original: "Can we change the restaurant?",
      language: "en", seq: 1 }],
  };
  const other = crypto.randomUUID();
  job.messages.push(
    { sender: other, id: "m2", original: "Demo restaurant B please", language: "en", seq: 2 },
    { ...job.messages[0], id: "m3", seq: 3, original: "That works for me" },
  );
  const previous = await generateProposal({ ...job, messages: [{ ...job.messages[0], original: "21:00" }] });
  expect(previous).not.toBeNull();
  job.previous = previous;
  const card = await generateProposal(job);
  expect(fetchStub).toHaveBeenCalledTimes(1);
  const envelope = JSON.parse(String(fetchStub.mock.calls[0][1]?.body));
  const sent = JSON.parse(envelope.contents[0].parts[0].text);
  expect(sent).toEqual({
    segment: { placeId: "meal", startAt: previous!.time, endAt: previous!.endAt, budgetWon: null },
    messages: job.messages.map((message, index) => ({
      speaker: index === 1 ? 2 : 1, original: message.original,
    })),
  });
  expect(card).toMatchObject({ placeId: "bistro", previousTime: previous!.time });
});

it("TC-SEC-08: successive plan interpretations for one session reach the local provider stub", async () => {
  vi.stubEnv("GEMINI_API_KEY", "test-only");
  vi.stubEnv("NIGHTMATE_LANGUAGE_MODEL", "fixture");
  const fetchStub = vi.fn().mockRejectedValue(new Error("fixture outage"));
  vi.stubGlobal("fetch", fetchStub);
  const { db, close } = createTestD1();
  try {
    const owner = crypto.randomUUID();
    for (let i = 0; i < 3; i++) {
      const request = new Request("https://nightmate.test/api/plans", {
        method: "POST",
        body: JSON.stringify({ requestId: crypto.randomUUID(), text: "성수 근처 놀 곳", locale: "ko", seoulDate: "2026-11-27" }),
      });
      const result = await planRoutes(request, { DB: db } as Env, owner);
      expect(result?.status).toBe(503);
      expect(await result?.json()).toMatchObject({ kind: "error", retryable: true });
    }
    expect(fetchStub).toHaveBeenCalledTimes(3);
  } finally { close(); }
});
