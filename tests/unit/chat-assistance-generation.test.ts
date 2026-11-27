import { afterEach, expect, it, vi } from "vitest";
import { fixture, request } from "../../data/seoul/fixtures/boundary";
import { plan } from "@/lib/itinerary-engine";
import * as seoulData from "@/services/seoul-data";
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
it.each([
  ["22:15", "22:45", null, null],
  ["22:14", "22:45", "last-order", "lastOrder"],
  ["22:15", "22:44", "closed", "closed"],
  [null, "22:45", "missing-evidence", "evidence"],
  ["22:15", null, "missing-evidence", "evidence"],
] as const)("checks a 22:15–22:45 meal in both paths with cutoffs %s / %s", async (order, exit, conflict, question) => {
  const snapshot = structuredClone(fixture);
  snapshot.id = "shared-meal-visit-test";
  snapshot.routes = [snapshot.routes[0]];
  const meal = snapshot.places.find(p => p.id === snapshot.routes[0].mealId)!;
  meal.lastOrder!.value = order;
  meal.exitBy!.value = exit;
  const load = vi.spyOn(seoulData, "loadSnapshot").mockResolvedValue(snapshot);

  const result = plan({ ...request, startAt: "2026-11-27T22:10:00+09:00" }, snapshot);
  expect(result.conflicts).toEqual(conflict ? [conflict] : []);
  expect(result.candidates).toHaveLength(conflict ? 0 : 1);
  const proposal = batch("22:15");
  proposal.segment = { ...proposal.segment, snapshotId: snapshot.id };
  const card = await generateProposal(proposal);
  expect(load).toHaveBeenCalledWith(snapshot.id);
  expect(card).toMatchObject({
    placeId: meal.id,
    time: "2026-11-27T22:15:00+09:00",
    endAt: "2026-11-27T22:45:00+09:00",
    question,
  });
});
it("greetings and ordinary chat preserve an existing acceptance", async () => {
  vi.stubEnv("GEMINI_API_KEY", "");
  const previous = await generateProposal(batch("after 20:40"));
  expect(previous?.lowerBound).toBe(true);
  for (const text of ["hello", "on my way", "after 20:40"]) {
    expect(await generateProposal({ ...batch(text), previous })).toBeNull();
  }
});
it("asks for evidence when the shared snapshot is unavailable", async () => {
  const proposal = batch("22:15");
  proposal.segment = { ...proposal.segment, snapshotId: "unavailable-snapshot" };
  expect(await generateProposal(proposal)).toMatchObject({
    snapshotId: "unavailable-snapshot",
    question: "evidence",
  });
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
