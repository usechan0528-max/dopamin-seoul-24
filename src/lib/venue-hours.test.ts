import { expect, it } from "vitest";
import { fixture, request } from "../../data/seoul/fixtures/boundary";
import { plan, revise } from "./itinerary-engine";
import { loadSnapshot } from "../services/seoul-data";

function dinner() {
  const snapshot = structuredClone(fixture);
  const meal = snapshot.places.find(p => p.id === "meal")!;
  snapshot.routes = [snapshot.routes[0]];
  snapshot.routes[0].legIds = ["seongsu-meal", "meal-platform"];
  const trip = { ...request, destinationId: "platform", startAt: "2026-11-27T22:10:00+09:00", arriveBy: "2026-11-28T02:00:00+09:00" };
  meal.lastOrder!.value = "22:15";
  meal.exitBy = { ...meal.lastOrder!, value: "23:15" };
  return { snapshot, meal, trip };
}

it("allows ordering at 22:15 and leaving at 23:15 after a 30 minute extension", () => {
  const { snapshot, meal, trip } = dinner();
  const first = plan(trip, snapshot).candidates[0];
  expect(first.segments.find(s => s.kind === "meal")?.startAt).toBe("2026-11-27T22:15:00+09:00");
  expect(revise(first, { extendMealMinutes: 30 }, snapshot).candidates).toHaveLength(1);
  meal.exitBy!.value = "23:14";
  expect(revise(first, { extendMealMinutes: 30 }, snapshot).conflicts).toEqual(["closed"]);
});

it("uses the next calendar day for a midnight order and departure", () => {
  const { snapshot, meal, trip } = dinner();
  trip.startAt = "2026-11-27T23:55:00+09:00";
  meal.lastOrder!.value = "00:00";
  meal.exitBy!.value = "00:30";
  expect(plan(trip, snapshot).candidates).toHaveLength(1);
  meal.lastOrder!.value = "23:59";
  expect(plan(trip, snapshot).conflicts).toEqual(["last-order"]);
  meal.lastOrder!.value = "00:00";
  meal.exitBy!.value = "00:29";
  expect(plan(trip, snapshot).conflicts).toEqual(["closed"]);
});

it("rejects an unverified exit or a kitchen cutoff outside the operating window", () => {
  const { snapshot, meal, trip } = dinner();
  meal.exitBy!.status = "unverified";
  expect(plan(trip, snapshot).conflicts).toEqual(["missing-evidence"]);
  meal.exitBy!.status = "confirmed";
  meal.lastOrder!.value = "17:30";
  expect(plan(trip, snapshot).conflicts).toEqual(["missing-evidence"]);
});

it.each(["lastOrder", "exitBy"] as const)("requires %s evidence for the operating date", (field) => {
  const { snapshot, meal, trip } = dinner();
  const stale = { ...snapshot.sources[0], id: "previous-day", appliesOn: "2026-11-26", weekday: 4 };
  snapshot.sources.push(stale);
  meal[field]!.sourceId = stale.id;
  expect(plan(trip, snapshot).conflicts).toEqual(["missing-evidence"]);
  delete meal[field];
  expect(plan(trip, snapshot).conflicts).toEqual(["missing-evidence"]);
});

it("loads the operator's Seongsu venue with unknown meal hours", async () => {
  const snapshot = await loadSnapshot("seoul-brewery-seongsu-2026-11-28");
  const meal = snapshot.places.find(p => p.kind === "meal")!;
  expect(meal.name).toBe("서울브루어리 성수");
  expect(meal.hours).toBeUndefined();
  for (const fact of [meal.lastOrder, meal.exitBy])
    expect(fact).toMatchObject({ value: null, status: "unverified" });
  expect(plan({ ...request, startAt: "2026-11-28T22:15:00+09:00", arriveBy: "2026-11-29T01:00:00+09:00" }, snapshot)).toEqual({ candidates: [], conflicts: ["missing-evidence"] });

  // Isolate the operator's missing cutoffs with a test-only route, price and window.
  const scenario = dinner();
  const visit = { ...meal, costWon: 0, hours: scenario.meal.hours };
  const route = scenario.snapshot.routes[0];
  const leg = { ...scenario.snapshot.legs[0], to: visit.id, sourceId: visit.sourceId };
  const onward = { ...leg, id: "onward", from: visit.id, to: "platform" };
  const routed = {
    ...snapshot,
    legs: [leg, onward],
    routes: [{ ...route, mealId: visit.id, legIds: [leg.id, onward.id], sourceId: visit.sourceId }],
    places: [...scenario.snapshot.places.filter(p => p.kind === "area" || p.kind === "stop")
      .map(p => ({ ...p, sourceId: visit.sourceId })), visit],
  };
  const trip = { ...scenario.trip, startAt: "2026-11-28T22:10:00+09:00", arriveBy: "2026-11-29T01:00:00+09:00" };
  expect(plan(trip, routed)).toEqual({ candidates: [], conflicts: ["missing-evidence"] });
  visit.lastOrder = { sourceId: visit.sourceId, status: "confirmed", value: "22:15" };
  visit.exitBy = { sourceId: visit.sourceId, status: "confirmed", value: "22:45" };
  expect(plan(trip, routed).candidates).toHaveLength(1);
});
