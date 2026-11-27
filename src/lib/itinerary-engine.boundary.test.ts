// Boundary cases from docs/TC_SPEC.md section 3. Expected times are computed
// by hand from the boundary fixture: last ride 23:40, 5 boarding minutes,
// last order 23:00, meal exit 01:00, toilet closing 22:30.
import { describe, expect, it } from "vitest";
import { fixture, request } from "../../data/seoul/fixtures/boundary";
import { plan, revise } from "./itinerary-engine";

const at = (time: string) => time + ":00+09:00";
const ids = (result: ReturnType<typeof plan>) =>
  result.candidates.map((c) => c.id);
const dinner = () => plan(request, fixture).candidates[0];

describe("itinerary engine boundaries", () => {
  it("TC-ENG-01/02: dinner then stroll, both arrive 00:02, dinner must leave by 23:25", () => {
    const result = plan(request, fixture);
    expect(ids(result)).toEqual(["dinner", "stroll"]);
    expect(result.conflicts).toEqual([]);
    expect(result.candidates.map((c) => c.totalCostWon)).toEqual([13550, 11050]);
    expect(result.candidates.map((c) => c.arrivalAt)).toEqual([
      at("2026-11-28T00:02"),
      at("2026-11-28T00:02"),
    ]);
    expect(result.candidates.map((c) => c.walkingMinutes)).toEqual([35, 49]);
    expect(result.candidates[0].latestDepartureAt).toBe(at("2026-11-27T23:25"));
  });

  it("TC-ENG-03: a required toilet closing at 22:30 reports closed, not no-route", () => {
    expect(plan({ ...request, requireToilet: true }, fixture)).toEqual({
      candidates: [],
      conflicts: ["closed"],
    });
  });

  it("TC-ENG-11: a 35 minute extension ends the meal exactly at 23:25 and drops the stroll", () => {
    const [candidate] = revise(dinner(), { extendMealMinutes: 35 }, fixture)
      .candidates;
    expect(candidate.id).toBe("dinner");
    expect(candidate.segments.find((s) => s.kind === "meal")?.endAt).toBe(
      at("2026-11-27T23:25"),
    );
    expect(candidate.segments.some((s) => s.kind === "stroll")).toBe(false);
    expect(candidate.arrivalAt).toBe(at("2026-11-28T00:02"));
  });

  it("TC-ENG-12: a 36 minute extension misses boarding", () => {
    expect(revise(dinner(), { extendMealMinutes: 36 }, fixture)).toEqual({
      candidates: [],
      conflicts: ["boarding"],
    });
  });

  it("TC-ENG-20: the venue check runs before boarding at the 01:00 exit", () => {
    // The 30 minute meal plus 130 starts 22:20 and ends exactly at the 01:00 exit.
    expect(
      revise(dinner(), { extendMealMinutes: 130 }, fixture).conflicts,
    ).toEqual(["boarding"]);
    expect(
      revise(dinner(), { extendMealMinutes: 131 }, fixture).conflicts,
    ).toEqual(["closed"]);
  });

  it("TC-ENG-13: a meal starting exactly at the 23:00 last order passes the order check", () => {
    // Dinner starts at 23:00 and fails only on boarding; stroll starts at 23:02.
    const result = plan({ ...request, startAt: at("2026-11-27T22:55") }, fixture);
    expect(result.candidates).toEqual([]);
    expect([...result.conflicts].sort()).toEqual(["boarding", "last-order"]);
  });

  it("TC-ENG-14: a meal starting at 23:01 is past the last order on every route", () => {
    expect(
      plan({ ...request, startAt: at("2026-11-27T22:56") }, fixture).conflicts,
    ).toEqual(["last-order"]);
  });

  it("TC-ENG-15/16: arriving by 00:02 has zero slack, by 00:01 misses the deadline", () => {
    const exact = plan({ ...request, arriveBy: at("2026-11-28T00:02") }, fixture);
    expect(ids(exact)).toEqual(["dinner", "stroll"]);
    expect(exact.candidates.map((c) => c.slackMinutes)).toEqual([0, 0]);
    expect(
      plan({ ...request, arriveBy: at("2026-11-28T00:01") }, fixture).conflicts,
    ).toEqual(["deadline"]);
  });

  it("TC-ENG-17/18: the budget boundary keeps only routes at or under the cap", () => {
    expect(ids(plan({ ...request, budgetWon: 13550 }, fixture))).toEqual([
      "dinner",
      "stroll",
    ]);
    const cheaper = plan({ ...request, budgetWon: 13549 }, fixture);
    expect(ids(cheaper)).toEqual(["stroll"]);
    expect(cheaper.conflicts).toEqual([]);
    expect(ids(plan({ ...request, budgetWon: 11050 }, fixture))).toEqual([
      "stroll",
    ]);
    expect(plan({ ...request, budgetWon: 11049 }, fixture).conflicts).toEqual([
      "budget",
    ]);
  });

  it("TC-ENG-19: the operating night runs from 00:00 to 06:00 the next morning", () => {
    const trip = (start: string, end: string) =>
      plan({ ...request, startAt: at(start), arriveBy: at(end) }, fixture)
        .conflicts;
    expect(trip("2026-11-26T23:59", "2026-11-27T02:00")).toEqual(["snapshot"]);
    expect(trip("2026-11-28T06:01", "2026-11-28T08:00")).toEqual(["snapshot"]);
    expect(trip("2026-11-28T06:00", "2026-11-28T08:00")).not.toContain(
      "snapshot",
    );
  });

  it("TC-ENG-30/31/32: malformed requests are rejected before routing", () => {
    for (const bad of [
      { budgetWon: -1 },
      { budgetWon: 1.5 },
      { startAt: "2026-11-27T13:15:00Z" },
      { startAt: "2026-11-27T22:15:30+09:00" },
      { arriveBy: "2026-11-27T22:14:00+09:00" },
    ]) {
      expect(plan({ ...request, ...bad }, fixture)).toEqual({
        candidates: [],
        conflicts: ["invalid-request"],
      });
    }
  });

  it("TC-ENG-35: area-only data without routes reports missing evidence", () => {
    expect(plan(request, { ...fixture, routes: [] }).conflicts).toEqual([
      "missing-evidence",
    ]);
  });

  it("TC-ENG-38/43: an unverified last order removes only that restaurant and flags the gap", () => {
    const copy = structuredClone(fixture);
    copy.places.find((p) => p.id === "meal")!.lastOrder!.status = "unverified";
    const result = plan(request, copy);
    expect(ids(result)).toEqual(["stroll"]);
    expect(result.conflicts).toEqual(["missing-evidence"]);
  });

  it("TC-ENG-50: locking the restaurant keeps only routes through it", () => {
    const result = revise(dinner(), { lockedPlaceIds: ["meal"] }, fixture);
    expect(ids(result)).toEqual(["dinner"]);
    expect(result.candidates[0].lockedPlaceIds).toEqual(["meal"]);
  });
});
