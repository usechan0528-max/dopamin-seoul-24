import { describe, expect, it } from "vitest";
import { fixture, request } from "../../data/seoul/fixtures/boundary";
import { seongsuJamsil } from "../../data/seoul/published/seongsu-jamsil";
import { publishedAreas } from "../../data/seoul/published/areas";
import { plan, revise } from "@/lib/itinerary-engine";
import {
  isSeoulTime,
  loadSnapshot,
  normalizeSnapshot,
  openingWindow,
  validDate,
} from "@/services/seoul-data";
import type { SeoulSnapshot } from "@/types/seoul-data";

describe("TC-ENG: 일정 계산 엔진 (itinerary-engine.ts)", () => {
  it("TC-ENG-01~05: 기본 계산, 출발 한계 23:25, 화장실 폐점, 후보 최대 2개, 도보 합계", () => {
    const result = plan(request, fixture);
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates.map((c) => c.id)).toEqual(["dinner", "stroll"]);
    expect(result.candidates.map((c) => c.totalCostWon)).toEqual([13550, 11050]);
    expect(result.candidates.map((c) => c.arrivalAt)).toEqual([
      "2026-11-28T00:02:00+09:00",
      "2026-11-28T00:02:00+09:00",
    ]);
    expect(result.candidates[0].latestDepartureAt).toBe(
      "2026-11-27T23:25:00+09:00",
    );
    expect(result.candidates[1].latestDepartureAt).toBe(
      "2026-11-27T23:23:00+09:00",
    );
    expect(result.candidates.map((c) => c.walkingMinutes)).toEqual([35, 49]);
    expect(result.candidates.map((c) => c.slackMinutes)).toEqual([13, 13]);

    const toilet = plan({ ...request, requireToilet: true }, fixture);
    expect(toilet.candidates).toEqual([]);
    expect(toilet.conflicts).toEqual(["closed"]);
  });

  it("TC-ENG-10~12: 식사 연장 +30분(산책 5분), +35분(산책 0분), +36분(boarding)", () => {
    const dinner = plan(request, fixture).candidates[0];
    const plus30 = revise(dinner, { extendMealMinutes: 30 }, fixture);
    expect(plus30.candidates).toHaveLength(1);
    expect(
      plus30.candidates[0].segments.find((s) => s.kind === "stroll")?.minutes,
    ).toBe(5);
    expect(plus30.candidates[0].arrivalAt).toBe("2026-11-28T00:02:00+09:00");

    const plus35 = revise(dinner, { extendMealMinutes: 35 }, fixture);
    expect(plus35.candidates).toHaveLength(1);
    expect(
      plus35.candidates[0].segments.find((s) => s.kind === "stroll"),
    ).toBeUndefined();

    const plus36 = revise(dinner, { extendMealMinutes: 36 }, fixture);
    expect(plus36.candidates).toEqual([]);
    expect(plus36.conflicts).toContain("boarding");
  });

  it("TC-ENG-13~14: 마지막 주문 23:00 경계(22:55 vs 22:56 출발)", () => {
    const at2255 = plan(
      { ...request, startAt: "2026-11-27T22:55:00+09:00" },
      fixture,
    );
    expect(at2255.candidates).toEqual([]);
    expect(new Set(at2255.conflicts)).toEqual(
      new Set(["boarding", "last-order"]),
    );

    const at2256 = plan(
      { ...request, startAt: "2026-11-27T22:56:00+09:00" },
      fixture,
    );
    expect(at2256.candidates).toEqual([]);
    expect(at2256.conflicts).toEqual(["last-order"]);
  });

  it("TC-ENG-15~16: 도착 기한 00:02(여유 0분) vs 00:01(deadline)", () => {
    const exact = plan(
      { ...request, arriveBy: "2026-11-28T00:02:00+09:00" },
      fixture,
    );
    expect(exact.candidates).toHaveLength(2);
    expect(exact.candidates[0].slackMinutes).toBe(0);

    const early = plan(
      { ...request, arriveBy: "2026-11-28T00:01:00+09:00" },
      fixture,
    );
    expect(early.candidates).toEqual([]);
    expect(early.conflicts).toEqual(["deadline"]);
  });

  it("TC-ENG-17~18: 예산 경계 13,550 / 13,549 / 11,049", () => {
    expect(plan({ ...request, budgetWon: 13550 }, fixture).candidates).toHaveLength(2);
    expect(
      plan({ ...request, budgetWon: 13549 }, fixture).candidates.map((c) => c.id),
    ).toEqual(["stroll"]);
    const under = plan({ ...request, budgetWon: 11049 }, fixture);
    expect(under.candidates).toEqual([]);
    expect(under.conflicts).toEqual(["budget"]);
  });

  it("TC-ENG-19~21: 운영일 00:00~다음날 06:00 경계, 영업 종료 01:00 경계, startAt==arriveBy", () => {
    expect(
      plan(
        {
          ...request,
          startAt: "2026-11-26T23:59:00+09:00",
          arriveBy: "2026-11-27T01:00:00+09:00",
        },
        fixture,
      ).conflicts,
    ).toEqual(["snapshot"]);

    // 06:00은 같은 운영일로 진입해 영업/탑승 검사를 거친다 (snapshot 아님)
    expect(
      plan(
        {
          ...request,
          startAt: "2026-11-28T06:00:00+09:00",
          arriveBy: "2026-11-28T07:00:00+09:00",
        },
        fixture,
      ).conflicts,
    ).not.toContain("snapshot");

    expect(
      plan(
        {
          ...request,
          startAt: "2026-11-28T06:01:00+09:00",
          arriveBy: "2026-11-28T07:00:00+09:00",
        },
        fixture,
      ).conflicts,
    ).toEqual(["snapshot"]);

    const dinner = plan(request, fixture).candidates[0];
    // 22:20 시작 + (30+130=160분) = 01:00 종료 → 영업 검사 통과, boarding 충돌
    expect(revise(dinner, { extendMealMinutes: 130 }, fixture).conflicts).toEqual([
      "boarding",
    ]);
    // 22:20 시작 + (30+131=161분) = 01:01 종료 → 영업 검사에서 closed
    expect(revise(dinner, { extendMealMinutes: 131 }, fixture).conflicts).toEqual([
      "closed",
    ]);

    const sameTime = plan(
      { ...request, arriveBy: request.startAt },
      fixture,
    );
    expect(sameTime.conflicts).not.toContain("invalid-request");
    expect(sameTime.candidates).toEqual([]);
  });

  it("TC-ENG-30~35: 입력 검증과 스냅샷·경로 부재 결정 테이블", () => {
    for (const budgetWon of [-1, 1.5, Number.NaN]) {
      expect(plan({ ...request, budgetWon }, fixture).conflicts).toEqual([
        "invalid-request",
      ]);
    }
    expect(
      plan(
        {
          ...request,
          startAt: "2026-11-28T00:16:00+09:00",
          arriveBy: "2026-11-28T00:15:00+09:00",
        },
        fixture,
      ).conflicts,
    ).toEqual(["invalid-request"]);

    for (const badTime of [
      "2026-11-27T22:15:00Z",
      "2026-11-27T22:15:00+08:00",
      "2026-11-27T22:15:30+09:00",
    ]) {
      expect(plan({ ...request, startAt: badTime }, fixture).conflicts).toEqual([
        "invalid-request",
      ]);
    }

    const dinner = plan(request, fixture).candidates[0];
    expect(
      revise(dinner, { extendMealMinutes: -5 }, fixture).conflicts,
    ).toEqual(["invalid-request"]);

    const otherSnapshot: SeoulSnapshot = { ...fixture, id: "other-snapshot" };
    expect(revise(dinner, {}, otherSnapshot).conflicts).toEqual(["snapshot"]);

    expect(plan(request, publishedAreas).conflicts).toEqual([
      "missing-evidence",
    ]);
  });

  it("TC-ENG-36~44: 근거 누락, 방향 불일치, 날짜 불일치, no-route 제거, 부분 성공", () => {
    // 구간 costWon null
    const nullCost = structuredClone(fixture);
    nullCost.routes = [nullCost.routes[0]];
    nullCost.legs.find((l) => l.id === "last-ride")!.costWon = null;
    expect(plan(request, nullCost).conflicts).toEqual(["missing-evidence"]);

    // lastOrder unverified / null
    const unverifiedOrder = structuredClone(fixture);
    unverifiedOrder.routes = [unverifiedOrder.routes[0]];
    unverifiedOrder.places.find((p) => p.id === "meal")!.lastOrder!.status =
      "unverified";
    expect(plan(request, unverifiedOrder).conflicts).toEqual([
      "missing-evidence",
    ]);

    // lastOrder 출처 날짜 불일치
    const mismatchedOrderDate = structuredClone(fixture);
    mismatchedOrderDate.routes = [mismatchedOrderDate.routes[0]];
    mismatchedOrderDate.sources.push({
      ...mismatchedOrderDate.sources[0],
      id: "prev-day",
      appliesOn: "2026-11-26",
      weekday: 4,
    });
    mismatchedOrderDate.places.find((p) => p.id === "meal")!.lastOrder!.sourceId =
      "prev-day";
    expect(plan(request, mismatchedOrderDate).conflicts).toEqual([
      "missing-evidence",
    ]);

    // 경로 출처 누락
    const missingRouteSource = structuredClone(fixture);
    missingRouteSource.routes = [
      { ...missingRouteSource.routes[0], sourceId: "nonexistent" },
    ];
    expect(plan(request, missingRouteSource).conflicts).toEqual([
      "missing-evidence",
    ]);

    // 출발지·도착지 불일치 → no-route
    expect(
      plan({ ...request, destinationId: "unknown" }, fixture).conflicts,
    ).toEqual(["no-route"]);

    // no-route와 budget이 섞이면 no-route 제거
    const mixed = plan({ ...request, budgetWon: 1000 }, fixture);
    expect(mixed.conflicts).toEqual(["budget"]);

    // 한 경로 성공 + 다른 경로 missing-evidence → 후보 + ["missing-evidence"]
    const partialMissing = structuredClone(fixture);
    partialMissing.places.find((p) => p.id === "meal")!.costWon = null;
    const partialMissingRes = plan(request, partialMissing);
    expect(partialMissingRes.candidates.map((c) => c.id)).toEqual(["stroll"]);
    expect(partialMissingRes.conflicts).toEqual(["missing-evidence"]);

    // 한 경로 성공 + 다른 경로 budget → 후보 + conflicts: []
    const partialBudget = plan({ ...request, budgetWon: 13549 }, fixture);
    expect(partialBudget.candidates.map((c) => c.id)).toEqual(["stroll"]);
    expect(partialBudget.conflicts).toEqual([]);
  });

  it("TC-ENG-50~55: 잠금, 완료 구간 무결성, 조건 수정(requireToilet/arriveBy/budgetWon)", () => {
    const dinner = plan(request, fixture).candidates[0];
    expect(
      revise(dinner, { lockedPlaceIds: ["meal"] }, fixture).candidates.map(
        (c) => c.id,
      ),
    ).toEqual(["dinner"]);

    // 잠근 장소를 지나는 경로가 예산 초과로 제외되면 locked 또는 budget
    expect(
      revise(dinner, { lockedPlaceIds: ["opposite"] }, fixture).conflicts,
    ).toEqual(["locked"]);

    // 식사 연장 시 다른 식당 경로(stroll)는 건너뜀
    const extended = revise(dinner, { extendMealMinutes: 10 }, fixture);
    expect(extended.candidates.map((c) => c.id)).toEqual(["dinner"]);

    // 완료 구간 ID가 선택 후보에 없음 → locked
    expect(
      revise(dinner, { completedSegmentIds: ["nonexistent-seg"] }, fixture)
        .conflicts,
    ).toContain("locked");

    // 조건 변경
    expect(
      revise(dinner, { requireToilet: true }, fixture).conflicts,
    ).toEqual(["closed"]);
    expect(
      revise(dinner, { arriveBy: "2026-11-28T00:01:00+09:00" }, fixture)
        .conflicts,
    ).toEqual(["deadline"]);
    expect(
      revise(dinner, { budgetWon: 13549 }, fixture).candidates.map((c) => c.id),
    ).toEqual(["stroll"]);
  });

  it("TC-ENG-60~68: 정렬(취향·도보·여유·ID) 및 후기 신호 반영 규칙", () => {
    const copy = structuredClone(fixture);
    const shortMeal = {
      ...structuredClone(copy.routes[0]),
      id: "alpha-short",
      strollMinutes: 0,
      tags: ["meal", "walk"],
    };
    const longMeal = {
      ...structuredClone(copy.routes[0]),
      id: "beta-long",
      strollMinutes: 20,
      tags: ["meal", "walk"],
    };
    copy.routes = [longMeal, shortMeal];

    // walkingPreference: less vs more
    expect(
      plan(
        { ...request, preferences: ["meal", "walk"], walkingPreference: "less" },
        copy,
      ).candidates.map((c) => c.id),
    ).toEqual(["alpha-short", "beta-long"]);
    expect(
      plan(
        { ...request, preferences: ["meal", "walk"], walkingPreference: "more" },
        copy,
      ).candidates.map((c) => c.id),
    ).toEqual(["beta-long", "alpha-short"]);

    // 모든 키 동률 → ID 사전순
    const tieA = { ...structuredClone(copy.routes[0]), id: "route-b", strollMinutes: 10 };
    const tieB = { ...structuredClone(copy.routes[0]), id: "route-a", strollMinutes: 10 };
    const tieSnap = { ...copy, routes: [tieA, tieB] };
    expect(plan(request, tieSnap).candidates.map((c) => c.id)).toEqual([
      "route-a",
      "route-b",
    ]);

    // TC-ENG-64: a short-walk vote preserves an already shortest-first order.
    // shortWalk는 이미 최단 도보가 1위여서 순위 변경이 없고 feedbackReason도 undefined(TC-ENG-68)
    const sameTaste = { ...request, preferences: ["meal", "walk"] };
    const shortRes = plan(sameTaste, fixture, {
      stroll: false,
      shortWalk: true,
    });
    expect(shortRes.candidates.map((c) => c.id)).toEqual(["dinner", "stroll"]);
    expect(shortRes.candidates[0].feedbackReason).toBeUndefined();

    // 명시 walkingPreference:"more" 지정 시 shortWalk 신호 무시
    const explicitMore = plan(
      { ...sameTaste, walkingPreference: "more" },
      fixture,
      { stroll: false, shortWalk: true },
    );
    expect(explicitMore.candidates.map((c) => c.id)).toEqual([
      "stroll",
      "dinner",
    ]);
    expect(explicitMore.candidates[0].feedbackReason).toBeUndefined();
  });
});

describe("TC-DAT: 서울 자료 검증 (seoul-data.ts)", () => {
  it("TC-DAT-01~05: validDate, isSeoulTime, openingWindow 경계값", () => {
    expect(validDate("2026-02-28")).toBe(true);
    expect(validDate("2026-02-29")).toBe(false);
    expect(validDate("2028-02-29")).toBe(true);
    expect(validDate("2026-13-01")).toBe(false);
    expect(validDate("2026-1-01")).toBe(false);

    expect(isSeoulTime("2026-11-27T23:59+09:00")).toBe(true);
    expect(isSeoulTime("2026-11-27T23:59:00+09:00")).toBe(true);
    expect(isSeoulTime("2026-11-27T24:00+09:00")).toBe(false);
    expect(isSeoulTime("2026-11-27T23:59:30+09:00")).toBe(false);

    const [s1, e1] = openingWindow("2026-11-27", {
      opens: "18:00",
      closes: "01:00",
    });
    expect(e1 - s1).toBe(7 * 3_600_000);

    // 개점=폐점 → 길이 0 (다음날로 넘기지 않음)
    const [s0, e0] = openingWindow("2026-11-27", {
      opens: "18:00",
      closes: "18:00",
    });
    expect(e0).toBe(s0);

    expect(() =>
      openingWindow("2026-11-27", { opens: "9:00", closes: "23:00" }),
    ).toThrow();
    expect(() =>
      openingWindow("2026-11-27", { opens: "18:00", closes: "25:00" }),
    ).toThrow();
  });

  it("TC-DAT-06~12, 16: normalizeSnapshot 무결성 규칙 및 입력 불변성", () => {
    // TC-DAT-06: 중복 ID / 빈 ID
    const dup = structuredClone(fixture);
    dup.places.push({ ...dup.places[0] });
    expect(() => normalizeSnapshot(dup)).toThrow(/duplicate or empty id/);

    const emptyId = structuredClone(fixture);
    emptyId.places[0].id = "   ";
    expect(() => normalizeSnapshot(emptyId)).toThrow(/duplicate or empty id/);

    // TC-DAT-07: weekday 불일치
    const badDay = structuredClone(fixture);
    badDay.sources[0].weekday = 1;
    expect(() => normalizeSnapshot(badDay)).toThrow();

    // TC-DAT-08: fixture↔published status 불일치
    const badFixtureStatus = structuredClone(fixture);
    badFixtureStatus.sources[0].status = "published";
    expect(() => normalizeSnapshot(badFixtureStatus)).toThrow(/source status/);

    const badPubStatus = structuredClone(publishedAreas);
    badPubStatus.sources[0].status = "fixture";
    expect(() => normalizeSnapshot(badPubStatus)).toThrow(/source status/);

    // TC-DAT-09: javascript: / ftp: URL 차단
    for (const url of ["javascript:alert(1)", "ftp://example.test/a.jpg"]) {
      const badPhoto = structuredClone(fixture);
      badPhoto.places[1].entrancePhoto = {
        value: url,
        status: "confirmed",
        sourceId: badPhoto.sources[0].id,
      };
      expect(() => normalizeSnapshot(badPhoto)).toThrow(/entrance photo URL/);
    }

    // TC-DAT-10: 승차 구간 검증
    const badRideFrom = structuredClone(fixture);
    badRideFrom.legs.find((l) => l.kind === "ride")!.from = "seongsu";
    expect(() => normalizeSnapshot(badRideFrom)).toThrow(
      /ride direction or time/,
    );

    const badRideDir = structuredClone(fixture);
    badRideDir.legs.find((l) => l.kind === "ride")!.direction = "성수";
    expect(() => normalizeSnapshot(badRideDir)).toThrow(
      /ride direction or time/,
    );

    const badRideTime = structuredClone(fixture);
    badRideTime.legs.find((l) => l.kind === "ride")!.departureAt = "23:40";
    expect(() => normalizeSnapshot(badRideTime)).toThrow(
      /ride direction or time/,
    );

    // TC-DAT-11: 끊긴 경로
    const disconnected = structuredClone(fixture);
    disconnected.routes[0].legIds = ["seongsu-meal", "last-ride"];
    expect(() => normalizeSnapshot(disconnected)).toThrow(/disconnected route/);

    // TC-DAT-12: mealId가 식당이 아님
    const badMeal = structuredClone(fixture);
    badMeal.routes[0].mealId = "seongsu";
    expect(() => normalizeSnapshot(badMeal)).toThrow(/route stop/);

    // TC-DAT-16: 원본 불변
    const original = structuredClone(fixture);
    const normalized = normalizeSnapshot(original);
    normalized.places[0].name = "MUTATED";
    expect(original.places[0].name).toBe(fixture.places[0].name);
  });

  it("TC-DAT-13~15: 원격 조회 실패 시 로컬 폴백 / 로컬 없음 전파 / ID 불일치 예외", async () => {
    const fallback = await loadSnapshot(fixture.id, async () => {
      throw new Error("network_down");
    });
    expect(fallback.id).toBe(fixture.id);

    await expect(
      loadSnapshot("no-local-copy", async () => {
        throw new Error("remote_only_boom");
      }),
    ).rejects.toThrow("remote_only_boom");

    await expect(
      loadSnapshot(fixture.id, async () => ({
        ...fixture,
        id: "wrong-id",
      })),
    ).rejects.toThrow(/snapshot identity/);
  });
});

it("TC-ENG-37/38/41/53: identifies the precise conflicting fact and protects completed walking", () => {
  const snapshot = structuredClone(fixture);
  snapshot.routes = [snapshot.routes[0]];
  const selected = plan(request, snapshot).candidates[0];
  const ride = snapshot.legs.find((leg) => leg.kind === "ride")!;
  const stop = snapshot.places.find((place) => place.id === ride.from)!;
  ride.direction = "opposite";
  expect(plan(request, snapshot).conflicts).toEqual(["missing-evidence"]);
  ride.direction = stop.direction;

  expect(plan({ ...request, startPlaceId: "wrong-origin" }, snapshot).conflicts).toEqual(["no-route"]);
  const meal = snapshot.places.find((place) => place.id === "meal")!;
  const originalOrder = meal.lastOrder;
  delete meal.lastOrder;
  expect(plan(request, snapshot).conflicts).toEqual(["missing-evidence"]);
  meal.lastOrder = originalOrder;

  const first = selected.segments[0];
  const completedWalk = snapshot.legs.find((leg) => leg.id === first.id)!;
  completedWalk.costWon = 1;
  expect(revise(selected, { completedSegmentIds: [first.id] }, snapshot)).toEqual({
    candidates: [], conflicts: ["locked"],
  });
});

it("reports incomplete route and ride evidence without returning a plausible candidate", () => {
  const singleRoute = () => {
    const snapshot = structuredClone(fixture);
    snapshot.routes = [snapshot.routes[0]];
    return snapshot;
  };
  for (const departure of [undefined, "not-a-timestamp"]) {
    const snapshot = singleRoute();
    snapshot.legs.find((leg) => leg.kind === "ride")!.departureAt = departure;
    expect(plan(request, snapshot)).toEqual({ candidates: [], conflicts: ["missing-evidence"] });
  }
  const missingLeg = singleRoute();
  missingLeg.routes[0].legIds.splice(1, 0, "absent");
  expect(plan(request, missingLeg).conflicts).toEqual(["missing-evidence"]);
  const missingMeal = singleRoute();
  missingMeal.places = missingMeal.places.filter((place) => place.id !== "meal");
  expect(plan(request, missingMeal).conflicts).toEqual(["missing-evidence"]);
  const emptySnapshot = { ...fixture, places: [], legs: [], routes: [] };
  expect(plan(request, emptySnapshot)).toEqual({ candidates: [], conflicts: ["no-route"] });
});


it("uses the boarding limit while a requested toilet stays open, and requires its hours", () => {
  const snapshot = structuredClone(fixture);
  const toilet = snapshot.places.find((p) => p.kind === "toilet")!;
  toilet.hours!.closes = "02:00";
  const required = { ...request, requireToilet: true };
  expect(plan(required, snapshot).candidates.map((c) => c.id)).toEqual(["dinner-toilet"]);
  delete toilet.hours;
  expect(plan(required, snapshot).conflicts).toEqual(["missing-evidence"]);
});

it("rejects a ride already missed before the meal and a route that omits its meal", () => {
  const snapshot = structuredClone(fixture);
  const route = snapshot.routes[0];
  snapshot.routes = [route];
  const ride = snapshot.legs.find((leg) => leg.kind === "ride")!;
  const walk = snapshot.legs.find((leg) => leg.id === "meal-platform")!;
  route.legIds = [ride.id, walk.id];
  ride.to = "meal";
  walk.to = "jamsil";
  const atPlatform = { ...request, startPlaceId: "platform", startAt: "2026-11-27T23:36:00+09:00", arriveBy: "2026-11-28T02:00:00+09:00" };
  expect(plan(atPlatform, snapshot).conflicts).toEqual(["boarding"]);
  route.legIds = [ride.id];
  ride.to = "jamsil";
  expect(plan({ ...atPlatform, startAt: request.startAt }, snapshot).conflicts).toEqual(["no-route"]);
  snapshot.legs[0].from = "absent-area";
  snapshot.legs[0].to = "jamsil";
  route.legIds = [snapshot.legs[0].id];
  expect(plan({ ...request, startPlaceId: "absent-area" }, snapshot).conflicts).toEqual(["no-route"]);
});

it("publishes dated restaurant cutoffs only when the matching evidence applies to the requested night", () => {
  const day = "2026-11-27";
  const origin = seongsuJamsil.startPlaceId;
  const destination = seongsuJamsil.destinationId;
  const source = { ...fixture.sources[0], id: "test-restaurant-hours", appliesOn: day };
  const lastOrder = { value: "22:47", status: "confirmed" as const, sourceId: source.id };
  const exitBy = { value: "00:43", status: "confirmed" as const, sourceId: source.id };
  const snapshot: SeoulSnapshot = {
    ...fixture,
    id: seongsuJamsil.id,
    sources: [source],
    places: [{ id: seongsuJamsil.stops[0].placeId, name: "Test restaurant", kind: "meal", sourceId: source.id, lastOrder, exitBy }],
    legs: [],
    routes: [],
  };
  const trip = { ...request, startPlaceId: origin, destinationId: destination };
  const evidence = (serviceDay?: string) => plan(trip, snapshot, undefined, serviceDay).courseEvidence;
  expect(evidence()).toMatchObject({ lastOrder: "22:47", exitBy: "00:43" });
  expect(evidence(day)).toMatchObject({ lastOrder: "22:47", exitBy: "00:43" });
  expect(evidence("2026-11-28")).toMatchObject({ lastOrder: null, exitBy: null });
  lastOrder.sourceId = "missing-source";
  expect(evidence(day)).toMatchObject({ lastOrder: null, exitBy: "00:43" });
});
