import { expect, it } from "vitest";
import { fixture, request } from "../../data/seoul/fixtures/boundary";
import { plan, revise } from "./itinerary-engine";

it("reserves ten walking minutes and five boarding minutes before 23:40", () => {
  const result = plan(request, fixture);
  expect(result.candidates).toHaveLength(2);
  const first = result.candidates[0];
  expect(first.latestDepartureAt).toBe("2026-11-27T23:25:00+09:00");
  const changed = revise(
    first,
    { extendMealMinutes: 30, lockedPlaceIds: ["meal"] },
    fixture,
  );
  expect(
    changed.candidates[0].segments.find((s) => s.kind === "stroll")?.minutes,
  ).toBe(5);
});

it("rejects a late arrival even after successful boarding", () => {
  expect(
    plan({ ...request, arriveBy: "2026-11-27T23:55:00+09:00" }, fixture)
      .conflicts,
  ).toContain("deadline");
});

it("excludes unknown costs and closed toilets", () => {
  const copy = structuredClone(fixture);
  copy.places.find((p) => p.id === "meal")!.costWon = null;
  expect(plan(request, copy).candidates).toHaveLength(1);
  expect(
    plan({ ...request, requireToilet: true }, fixture).candidates,
  ).toHaveLength(0);
});

it("checks the exact boarding boundary and the following local arrival date", () => {
  const onlyDinner = { ...fixture, routes: [fixture.routes[0]] };
  const atLimit = { ...request, startAt: "2026-11-27T22:50:00+09:00" };
  const result = plan(atLimit, onlyDinner);
  expect(result.candidates[0].arrivalAt).toBe("2026-11-28T00:02:00+09:00");
  expect(result.candidates[0].slackMinutes).toBe(13);
  expect(
    plan({ ...atLimit, startAt: "2026-11-27T22:51:00+09:00" }, onlyDinner)
      .conflicts,
  ).toEqual(["boarding"]);
});

it("preserves completed prefixes, pinned places and the previous revision duration", () => {
  const first = plan(request, fixture).candidates[0];
  const changed = revise(
    first,
    {
      completedSegmentIds: ["seongsu-meal"],
      lockedPlaceIds: ["meal"],
      extendMealMinutes: 10,
    },
    fixture,
  ).candidates[0];
  expect(changed.segments[0]).toEqual(first.segments[0]);
  const again = revise(changed, { extendMealMinutes: 20 }, fixture)
    .candidates[0];
  expect(again.segments.find((s) => s.kind === "meal")?.minutes).toBe(60);
  expect(
    revise(
      first,
      { completedSegmentIds: ["meal"], extendMealMinutes: 1 },
      fixture,
    ).conflicts,
  ).toContain("locked");
});

it("honors last order, direction, missing travel time and verified cost", () => {
  const copy = structuredClone(fixture);
  copy.routes = [copy.routes[0]];
  expect(plan({ ...request, budgetWon: 13549 }, copy).conflicts).toEqual([
    "budget",
  ]);
  const meal = copy.places.find((p) => p.id === "meal")!;
  meal.lastOrder!.value = "22:19";
  expect(plan(request, copy).conflicts).toEqual(["last-order"]);
  meal.lastOrder!.value = "22:20";
  expect(plan(request, copy).candidates).toHaveLength(1);
  copy.legs[0].minutes = null;
  expect(plan(request, copy).conflicts).toEqual(["missing-evidence"]);
  copy.legs[0].minutes = 5;
  copy.legs.find((l) => l.kind === "ride")!.direction = "성수";
  expect(plan(request, copy).candidates).toHaveLength(0);
});

it("shortens an optional stroll to visit a toilet before closing", () => {
  const copy = structuredClone(fixture);
  copy.places.find((p) => p.kind === "toilet")!.hours!.closes = "23:05";
  const result = plan({ ...request, requireToilet: true }, copy);
  expect(
    result.candidates[0]?.segments.find((s) => s.kind === "stroll")?.minutes,
  ).toBe(10);
});

it("preserves a completed segment loaded from storage regardless of object key order", () => {
  const first = plan(request, fixture).candidates[0];
  first.segments = first.segments.map(
    (segment) =>
      Object.fromEntries(Object.entries(segment).reverse()) as typeof segment,
  );
  expect(
    revise(first, { completedSegmentIds: [first.segments[0].id] }, fixture)
      .candidates.length,
  ).toBeGreaterThan(0);
});

it("orders feasible routes by taste, walking preference and arrival slack, then caps at two", () => {
  const copy = structuredClone(fixture);
  const third = structuredClone(copy.routes[0]);
  third.id = "longer-stroll";
  third.strollMinutes = 28;
  copy.routes.push(third);
  expect(
    plan({ ...request, preferences: ["walk"] }, copy).candidates.map(
      (c) => c.id,
    ),
  ).toEqual(["stroll", "dinner"]);
  expect(
    plan({ ...request, walkingPreference: "more" }, copy).candidates.map(
      (c) => c.id,
    ),
  ).toEqual(["longer-stroll", "dinner"]);
  const earlier = structuredClone(copy.legs.find((l) => l.kind === "ride")!);
  earlier.id = "earlier-ride";
  earlier.departureAt = "2026-11-27T23:35:00+09:00";
  copy.legs.push(earlier);
  third.strollMinutes = copy.routes[0].strollMinutes;
  third.legIds[2] = earlier.id;
  expect(plan(request, copy).candidates[0].id).toBe(third.id);
});

it("reports a stale operating date and an unpriced alternative", () => {
  expect(
    plan(
      {
        ...request,
        startAt: "2026-11-28T22:15:00+09:00",
        arriveBy: "2026-11-29T00:15:00+09:00",
      },
      fixture,
    ).conflicts,
  ).toContain("snapshot");
  const copy = structuredClone(fixture);
  copy.places.find((p) => p.id === "meal")!.costWon = null;
  expect(plan(request, copy).conflicts).toContain("missing-evidence");
});

it("excludes a required fact dated for another operating day", () => {
  const copy = structuredClone(fixture);
  const source = { ...copy.sources[0], id: "older", appliesOn: "2026-11-20" };
  copy.sources.push(source);
  copy.places.find((p) => p.id === "meal")!.sourceId = source.id;
  expect(plan(request, copy).conflicts).toContain("missing-evidence");
});

const lateTrip = {
  ...request,
  startAt: "2026-11-27T22:50:00+09:00",
  preferences: ["meal", "walk"],
};
const likesStrolls = { stroll: true, shortWalk: false };

it("uses a personal stroll review before truncation and explains only a promotion", () => {
  const duplicate = { ...fixture.routes[0], id: "dinner-b" };
  const snapshot = { ...fixture, routes: [...fixture.routes, duplicate] };
  const baseline = plan(lateTrip, snapshot);
  expect(baseline.candidates.map((c) => c.id)).toEqual(["dinner", "dinner-b"]);
  const result = plan(lateTrip, snapshot, likesStrolls);
  expect(result.candidates.map((c) => c.id)).toEqual(["stroll", "dinner"]);
  expect(result.candidates.map((c) => c.feedbackReason)).toEqual([
    "stroll",
    undefined,
  ]);
  expect(plan(lateTrip, snapshot, { stroll: false, shortWalk: false })).toEqual(
    baseline,
  );
});

it("retains the base order for conflicting signals, today's request, or infeasible trips", () => {
  const baseline = plan(lateTrip, fixture);
  expect(plan(lateTrip, fixture, { stroll: true, shortWalk: true })).toEqual(
    baseline,
  );
  expect(plan(lateTrip, fixture, { stroll: false, shortWalk: true })).toEqual(
    baseline,
  );
  for (const explicit of [
    { ...lateTrip, preferences: ["meal"] },
    { ...lateTrip, walkingPreference: "less" as const },
    { ...lateTrip, budgetWon: 0 },
    { ...lateTrip, arriveBy: "2026-11-27T23:55:00+09:00" },
  ]) {
    expect(plan(explicit, fixture, likesStrolls)).toEqual(
      plan(explicit, fixture),
    );
  }
});

it("TC-ENG-64/65/68: tied shortest walks share a vote and offset a stroll promotion before the two-route cutoff", () => {
  const sameWalk = { ...fixture.routes[0], id: "dinner-b" };
  const snapshot = { ...fixture, routes: [...fixture.routes, sameWalk] };
  const baseline = plan(lateTrip, snapshot);
  expect(baseline.candidates.map((candidate) => candidate.id)).toEqual(["dinner", "dinner-b"]);
  expect(baseline.candidates.map((candidate) => candidate.walkingMinutes)).toEqual([15, 15]);
  expect(plan(lateTrip, snapshot, { stroll: false, shortWalk: true })).toEqual(baseline);
  expect(plan(lateTrip, snapshot, { stroll: true, shortWalk: false }).candidates.map((candidate) => candidate.id))
    .toEqual(["stroll", "dinner"]);
  const competingSignals = plan(lateTrip, snapshot, { stroll: true, shortWalk: true });
  expect(competingSignals).toEqual(baseline);
  expect(competingSignals.candidates.map((candidate) => candidate.feedbackReason)).toEqual([undefined, undefined]);
});

it("checks the deadline on a walking-only return route at exact arrival and one minute earlier", () => {
  const snapshot = structuredClone(fixture);
  const route = snapshot.routes[0];
  const walkHome = snapshot.legs.find((leg) => leg.id === "meal-platform")!;
  snapshot.routes = [{ ...route, legIds: ["seongsu-meal", walkHome.id], strollMinutes: 0 }];
  walkHome.to = request.destinationId;
  const atDeadline = { ...request, arriveBy: "2026-11-27T23:00:00+09:00" };
  expect(plan(atDeadline, snapshot).candidates[0]).toMatchObject({ arrivalAt: atDeadline.arriveBy, slackMinutes: 0 });
  expect(plan({ ...request, arriveBy: "2026-11-27T22:59:00+09:00" }, snapshot))
    .toEqual({ candidates: [], conflicts: ["deadline"] });
});
