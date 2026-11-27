import { expect, type BrowserContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { Candidate } from "../../src/types/itinerary";

export async function startSession(context: BrowserContext) {
  const session = await context.request.post("/api/session");
  expect(session.status()).toBe(200);
  expect(
    (await context.cookies()).find((c) => c.name === "nm_session")?.httpOnly,
  ).toBe(true);
}

export async function seedMeal(context: BrowserContext) {
  const created = await context.request.post("/api/plans", {
    data: {
      requestId: randomUUID(),
      seoulDate: "2026-11-27",
      locale: "en",
      text: "Leave Seongsu after 8pm, dinner for 20,000 won, reach Jamsil by 00:30 tomorrow",
    },
  });
  expect(created.status()).toBe(200);
  const first = await created.json();
  const candidates: Candidate[] = first.result.candidates;
  expect(candidates).toHaveLength(2);
  const selected = await selectCandidate(
    context,
    first.id,
    first.version,
    candidates[0].id,
  );
  const meal = selected.selected.segments.find((s) => s.kind === "meal")!;
  return { planId: first.id, version: selected.version, candidates, meal };
}

export async function selectCandidate(
  context: BrowserContext,
  id: string,
  version: number,
  candidateId: string,
) {
  const response = await context.request.post(
    "/api/plans/" + id + "/selections",
    {
      data: {
        requestId: randomUUID(),
        baseVersion: version,
        candidateId,
      },
    },
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as { version: number; selected: Candidate };
}

export async function publishMeal(
  context: BrowserContext,
  planId: string,
  segmentId: string,
  ttl: number,
) {
  const result = await context.request.post("/api/listings", {
    data: {
      requestId: randomUUID(),
      planId,
      segmentId,
      deadline: new Date(Date.now() + ttl).toISOString(),
      language: "ko",
    },
  });
  expect(result.status()).toBe(200);
  return (await result.json()).id as string;
}
