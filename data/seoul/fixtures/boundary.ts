import type { PlanRequest } from "../../../src/types/itinerary";
import type { Place, Leg, SeoulSnapshot } from "../../../src/types/seoul-data";

export const request: PlanRequest = {
  startPlaceId: "seongsu",
  destinationId: "jamsil",
  startAt: "2026-11-27T22:15:00+09:00",
  arriveBy: "2026-11-28T00:15:00+09:00",
  budgetWon: 20000,
  preferences: ["meal"],
};
const sourceId = "boundary-spec";
const unknown = { value: null, status: "unverified" as const, sourceId };
function meal(id: string, name: string, costWon: number): Place {
  return {
    id,
    name,
    costWon,
    kind: "meal",
    sourceId,
    hours: { opens: "18:00", closes: "01:00" },
    entrance: unknown,
    exitBy: { value: "01:00", status: "scheduled", sourceId },
    mainRoad: unknown,
    lastOrder: { value: "23:00", status: "scheduled", sourceId },
  };
}
function walk(from: string, to: string, minutes: number): Leg {
  return {
    id: from + "-" + to,
    from,
    to,
    minutes,
    kind: "walk",
    costWon: 0,
    sourceId,
  };
}

export const fixture: SeoulSnapshot = {
  id: "boundary-2026-11-27",
  kind: "fixture",
  asOf: "2026-11-27",
  sources: [
    {
      id: sourceId,
      reference:
        "docs/ARCHITECTURE.md#시연-통과-기준 (synthetic prices, places and times)",
      appliesOn: "2026-11-27",
      weekday: 5,
      checkedAt: "2026-11-27T00:00:00+09:00",
      status: "fixture",
    },
  ],
  places: [
    { id: "seongsu", name: "시연 성수 출발점", kind: "area", sourceId },
    meal("meal", "시연 식당 A", 12000),
    meal("bistro", "시연 식당 B", 9500),
    {
      id: "toilet",
      name: "시연 화장실",
      kind: "toilet",
      costWon: 0,
      hours: { opens: "18:00", closes: "22:30" },
      sourceId,
    },
    {
      id: "platform",
      name: "시연 정류소",
      direction: "잠실",
      kind: "stop",
      sourceId,
    },
    {
      id: "opposite",
      name: "시연 정류소",
      direction: "성수",
      kind: "stop",
      sourceId,
    },
    { id: "jamsil", name: "시연 잠실 도착점", kind: "area", sourceId },
  ],
  legs: [
    walk("seongsu", "meal", 5),
    walk("seongsu", "bistro", 7),
    walk("meal", "platform", 10),
    walk("bistro", "platform", 12),
    walk("meal", "toilet", 2),
    walk("toilet", "platform", 10),
    {
      id: "last-ride",
      from: "platform",
      to: "jamsil",
      minutes: 22,
      costWon: 1550,
      departureAt: "2026-11-27T23:40:00+09:00",
      kind: "ride",
      direction: "잠실",
      sourceId,
    },
  ],
  routes: [
    {
      id: "dinner",
      mealId: "meal",
      mealMinutes: 30,
      strollMinutes: 20,
      tags: ["meal"],
      legIds: ["seongsu-meal", "meal-platform", "last-ride"],
      sourceId,
    },
    {
      id: "stroll",
      mealId: "bistro",
      mealMinutes: 20,
      strollMinutes: 30,
      tags: ["walk"],
      legIds: ["seongsu-bistro", "bistro-platform", "last-ride"],
      sourceId,
    },
    {
      id: "dinner-toilet",
      mealId: "meal",
      toiletId: "toilet",
      mealMinutes: 30,
      strollMinutes: 20,
      tags: ["meal"],
      legIds: ["seongsu-meal", "meal-toilet", "toilet-platform", "last-ride"],
      sourceId,
    },
  ],
};
