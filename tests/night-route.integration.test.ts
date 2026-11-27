import { expect, it } from "vitest";
import { fixture, request } from "../data/seoul/fixtures/boundary";
import { plan, revise } from "../src/lib/itinerary-engine";
import { loadJamsilLastTrain, type Timetable } from "../src/services/jamsil-last-train";

it("a longer dinner misses the through train when the measured gate-to-platform walk is reserved", () => {
  const saturday = "2026-11-28";
  // Synthetic Saturday service and a measured walk only for this boundary test.
  const departure = { line: "2", station: "뚝섬", direction: "IN", day: "SAT",
    train: "integration", terminal: "잠실", departure: "23:20:00", arrival: "" };
  const table: Timetable = {
    source: { reference: "integration fixture", validFrom: saturday, validThrough: saturday },
    serviceDate: saturday, serviceDay: "SAT", complete: true,
    rows: [departure, { ...departure, station: "잠실", departure: "", arrival: "23:40:00" }],
  };
  const trip = loadJamsilLastTrain(saturday, table).trip!;
  expect(trip).toBeTruthy();
  const snapshot = structuredClone(fixture);
  snapshot.asOf = saturday;
  Object.assign(snapshot.sources[0], { appliesOn: saturday, weekday: 6 });
  const route = snapshot.routes[0];
  snapshot.routes = [route];
  const walk = snapshot.legs.find(l => l.id === "meal-platform")!;
  const ride = snapshot.legs.find(l => l.kind === "ride" && l.to === request.destinationId)!;
  const sourceId = walk.sourceId;
  snapshot.places.push({ id: "forest-gate", kind: "area", name: "시험용 서울숲 문", sourceId });
  walk.to = "forest-gate";
  walk.minutes = 5;
  snapshot.legs.push({ ...walk, id: "gate-platform", from: walk.to, to: ride.from, minutes: 12 });
  ride.departureAt = trip.departureAt;
  ride.minutes = (Date.parse(trip.arrivalAt) - Date.parse(trip.departureAt)) / 60000;
  route.legIds = ["seongsu-meal", walk.id, "gate-platform", ride.id];
  const conditions = { ...request, startAt: saturday + "T22:10:00+09:00", arriveBy: "2026-11-29T00:15:00+09:00" };
  const candidate = plan(conditions, snapshot).candidates[0];
  expect(candidate?.arrivalAt).toBe(trip.arrivalAt);
  expect(revise(candidate, { extendMealMinutes: 30 }, snapshot)).toMatchObject({ candidates: [], conflicts: ["boarding"] });
  snapshot.legs.find(l => l.id === "gate-platform")!.minutes = null;
  expect(plan(conditions, snapshot)).toMatchObject({ candidates: [], conflicts: ["missing-evidence"] });
});
