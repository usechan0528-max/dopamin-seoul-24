import { seongsuJamsil } from "../../data/seoul/published/seongsu-jamsil";
import { loadJamsilLastTrain } from "../services/jamsil-last-train";
import type {
  Candidate,
  Conflict,
  FeedbackSignals,
  PlanChange,
  PlanRequest,
  PlanResult,
  Segment,
} from "../types/itinerary";
import type { Place, Route, SeoulSnapshot } from "../types/seoul-data";
import { isSeoulTime, openingWindow } from "../services/seoul-data";
import { checkVisit } from "./visit-availability";

const minute = 60_000;
const boardingMinutes = 5;
const toiletMinutes = 3;

function localTime(time: number) {
  return new Date(time + 9 * 60 * minute).toISOString().slice(0, 19) + "+09:00";
}
function validAmount(n: number | null | undefined): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

function evaluate(
  route: Route,
  request: PlanRequest,
  snapshot: SeoulSnapshot,
  mealMinutes: number,
  operatingDate: string,
): Candidate | Conflict {
  const legs = route.legIds.map((id) =>
    snapshot.legs.find((leg) => leg.id === id),
  );
  if (
    legs[0]?.from !== request.startPlaceId ||
    legs.at(-1)?.to !== request.destinationId ||
    Boolean(route.toiletId) !== Boolean(request.requireToilet)
  )
    return "no-route";
  if (!legs.every((leg) => leg !== undefined)) return "missing-evidence";
  const datedSources = new Set(
    snapshot.sources
      .filter((s) => s.appliesOn === operatingDate)
      .map((s) => s.id),
  );
  const visits = [route.mealId, route.toiletId].filter(Boolean);
  if (
    visits.some(
      (id) =>
        !datedSources.has(
          snapshot.places.find((p) => p.id === id)?.sourceId ?? "",
        ),
    ) ||
    legs.some((leg) => !datedSources.has(leg.sourceId))
  )
    return "missing-evidence";
  if (
    legs.some((l) => !validAmount(l.minutes) || !validAmount(l.costWon))
  )
    return "missing-evidence";

  // Work backwards to reserve all transfers, visits and the final arrival deadline.
  const deadlines = new Map<string, { time: number; reason: Conflict }>();
  let latest = Date.parse(request.arriveBy);
  let limitingCondition: Conflict = "deadline";
  for (const leg of [...legs].reverse()) {
    latest -= leg.minutes! * minute;
    if (leg.kind === "ride") {
      const stop = snapshot.places.find((p) => p.id === leg.from);
      if (
        !leg.departureAt ||
        !isSeoulTime(leg.departureAt) ||
        !leg.direction ||
        stop?.direction !== leg.direction
      )
        return "missing-evidence";
      const departure = Date.parse(leg.departureAt);
      if (departure > latest) return limitingCondition;
      latest = departure - boardingMinutes * minute;
      limitingCondition = "boarding";
    }
    deadlines.set(leg.id, { time: latest, reason: limitingCondition });
    if (leg.from === route.toiletId) {
      const toilet = snapshot.places.find((p) => p.id === route.toiletId);
      const source = snapshot.sources.find((s) => s.id === toilet?.sourceId);
      if (!toilet?.hours || !source) return "missing-evidence";
      const [, close] = openingWindow(source.appliesOn, toilet.hours);
      if (close < latest) {
        latest = close;
        limitingCondition = "closed";
      }
      latest -= toiletMinutes * minute;
    }
    if (leg.from === route.mealId) latest -= mealMinutes * minute;
  }

  const segments: Segment[] = [];
  let time = Date.parse(request.startAt);
  let mealDeparture = 0;
  function add(
    id: string,
    kind: Segment["kind"],
    from: string,
    to: string,
    minutes: number,
    costWon: number,
    sourceId: string,
  ) {
    const startAt = localTime(time);
    time += minutes * minute;
    segments.push({
      id,
      kind,
      from,
      to,
      minutes,
      costWon,
      sourceId,
      startAt,
      endAt: localTime(time),
    });
  }
  for (const leg of legs) {
    const place = snapshot.places.find((p) => p.id === leg.from);
    if (!place) return "no-route";
    if (place.id === route.mealId || place.id === route.toiletId) {
      const isMeal = place.id === route.mealId;
      const minutes = isMeal ? mealMinutes : toiletMinutes;
      const conflict = checkVisit(place, time, minutes, snapshot);
      if (conflict) return conflict;
      add(
        place.id,
        isMeal ? "meal" : "toilet",
        place.id,
        place.id,
        minutes,
        place.costWon!,
        place.sourceId,
      );
      if (isMeal) {
        const limit = deadlines.get(leg.id)!;
        mealDeparture = limit.time;
        const spare = (mealDeparture - time) / minute;
        if (spare < 0) return limit.reason;
        const stroll = Math.min(route.strollMinutes, spare);
        if (stroll)
          add(
            "stroll-" + place.id,
            "stroll",
            place.id,
            place.id,
            stroll,
            0,
            route.sourceId,
          );
      }
    }
    if (leg.kind === "ride") {
      const departure = Date.parse(leg.departureAt!);
      if (time > departure - boardingMinutes * minute) return "boarding";
      time = departure;
    }
    add(
      leg.id,
      leg.kind,
      leg.from,
      leg.to,
      leg.minutes!,
      leg.costWon!,
      leg.sourceId,
    );
  }
  if (!mealDeparture) return "no-route";
  const totalCostWon = segments.reduce(
    (sum, segment) => sum + segment.costWon,
    0,
  );
  if (totalCostWon > request.budgetWon) return "budget";
  const walkingMinutes = segments.reduce(
    (sum, s) =>
      sum + (s.kind === "walk" || s.kind === "stroll" ? s.minutes : 0),
    0,
  );
  return {
    id: route.id,
    snapshotId: snapshot.id,
    request,
    segments,
    totalCostWon,
    walkingMinutes,
    arrivalAt: localTime(time),
    slackMinutes: (Date.parse(request.arriveBy) - time) / minute,
    latestDepartureAt: localTime(mealDeparture),
    lockedPlaceIds: [],
    completedSegmentIds: [],
  };
}

function calculate(
  request: PlanRequest,
  snapshot: SeoulSnapshot,
  selected?: Candidate,
  change: PlanChange = {},
  signals?: FeedbackSignals,
): PlanResult {
  const empty = (reason: Conflict): PlanResult => ({
    candidates: [],
    conflicts: [reason],
  });
  if (
    !validAmount(request.budgetWon) ||
    !validAmount(change.extendMealMinutes ?? 0) ||
    !isSeoulTime(request.startAt) ||
    !isSeoulTime(request.arriveBy) ||
    Date.parse(request.startAt) > Date.parse(request.arriveBy)
  )
    return empty("invalid-request");
  if (selected && selected.snapshotId !== snapshot.id) return empty("snapshot");
  if (!snapshot.routes.length && snapshot.places.length)
    return empty("missing-evidence");
  const locked = [
    ...new Set([
      ...(selected?.lockedPlaceIds ?? []),
      ...(change.lockedPlaceIds ?? []),
    ]),
  ];
  const completed = [
    ...new Set([
      ...(selected?.completedSegmentIds ?? []),
      ...(change.completedSegmentIds ?? []),
    ]),
  ];
  const conflicts = new Set<Conflict>();
  const ranked: { candidate: Candidate; score: number }[] = [];
  const previousSegments = selected?.segments ?? [];
  const oldMeal = previousSegments.find((s) => s.kind === "meal");
  for (const route of snapshot.routes) {
    const operatingDate = snapshot.sources.find(
      (s) => s.id === route.sourceId,
    )?.appliesOn;
    if (!operatingDate) {
      conflicts.add("missing-evidence");
      continue;
    }
    const operatingDay = Date.parse(operatingDate + "T00:00:00+09:00");
    const start = Date.parse(request.startAt);
    // A Seoul night continues through 06:00 the following morning.
    if (start < operatingDay || start > operatingDay + 30 * 60 * minute) {
      conflicts.add("snapshot");
      continue;
    }
    const meal =
      oldMeal?.from === route.mealId ? oldMeal.minutes : route.mealMinutes;
    if (change.extendMealMinutes && oldMeal?.from !== route.mealId) continue;
    const candidate = evaluate(
      route,
      request,
      snapshot,
      meal + (change.extendMealMinutes ?? 0),
      operatingDate,
    );
    if (typeof candidate === "string") {
      conflicts.add(candidate);
      continue;
    }
    if (
      locked.some(
        (id) => !candidate.segments.some((s) => s.from === id || s.to === id),
      ) ||
      completed.some((id) => {
        const index = previousSegments.findIndex((s) => s.id === id);
        return (
          index < 0 ||
          previousSegments.slice(0, index + 1).some((before, i) => {
            const after = candidate.segments[i];
            return (
              !after ||
              (Object.keys(after) as (keyof Segment)[]).some(
                (key) => before[key] !== after[key],
              )
            );
          })
        );
      })
    ) {
      conflicts.add("locked");
      continue;
    }
    candidate.lockedPlaceIds = locked;
    candidate.completedSegmentIds = completed;
    const score = route.tags.filter((tag) =>
      request.preferences?.includes(tag),
    ).length;
    ranked.push({ candidate, score });
  }
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      (request.walkingPreference === "more" ? -1 : 1) *
        (a.candidate.walkingMinutes - b.candidate.walkingMinutes) ||
      b.candidate.slackMinutes - a.candidate.slackMinutes ||
      a.candidate.id.localeCompare(b.candidate.id),
  );
  if (signals?.stroll || signals?.shortWalk) {
    // The existing order is also the tiebreaker when two past preferences disagree.
    const shortestByTaste = new Map<number, number>();
    for (const { candidate, score } of ranked) {
      const shortest = shortestByTaste.get(score) ?? Infinity;
      shortestByTaste.set(score, Math.min(shortest, candidate.walkingMinutes));
    }
    const personalized = ranked.map(({ candidate, score }, originalIndex) => {
      const stroll =
        signals.stroll && candidate.segments.some((s) => s.kind === "stroll");
      const shortWalk =
        signals.shortWalk &&
        candidate.walkingMinutes === shortestByTaste.get(score);
      return {
        candidate,
        score,
        votes: Number(stroll) + Number(shortWalk),
        originalIndex,
      };
    });
    personalized.sort(
      (a, b) =>
        b.score - a.score ||
        (request.walkingPreference &&
        a.candidate.walkingMinutes !== b.candidate.walkingMinutes
          ? a.originalIndex - b.originalIndex
          : 0) ||
        b.votes - a.votes ||
        a.originalIndex - b.originalIndex,
    );
    personalized.forEach((row, index) => {
      ranked[index] = row;
      if (row.originalIndex > index) {
        // Shortest walks already lead their taste group unless today's explicit
        // walking preference fixes the order. Only a stroll vote can promote.
        row.candidate.feedbackReason = "stroll";
      }
    });
  }
  if (ranked.length)
    return {
      candidates: ranked.slice(0, 2).map((row) => row.candidate),
      conflicts: conflicts.has("missing-evidence") ? ["missing-evidence"] : [],
    };
  if (conflicts.size > 1) conflicts.delete("no-route");
  return {
    candidates: [],
    conflicts: conflicts.size ? [...conflicts] : ["no-route"],
  };
}
export function plan(
  request: PlanRequest,
  snapshot: SeoulSnapshot,
  signals?: FeedbackSignals,
  operatingDate?: string,
): PlanResult {
  const result = calculate(request, snapshot, undefined, {}, signals);
  if (!result.conflicts.includes("invalid-request") &&
      snapshot.id === seongsuJamsil.id &&
      request.startPlaceId === seongsuJamsil.startPlaceId &&
      request.destinationId === seongsuJamsil.destinationId) {
    const meal = snapshot.places.find(p => p.id === seongsuJamsil.stops[0].placeId);
    const serviceDate = operatingDate ?? request.startAt.slice(0, 10);
    const datedTime = (fact: Place["lastOrder"]) =>
      fact && fact.status !== "unverified" &&
      snapshot.sources.some(source => source.id === fact.sourceId && source.appliesOn === serviceDate)
        ? fact.value : null;
    return { ...result, publishedCourseId: seongsuJamsil.id, courseEvidence: {
      lastOrder: datedTime(meal?.lastOrder), exitBy: datedTime(meal?.exitBy),
      transit: loadJamsilLastTrain(serviceDate),
    } };
  }
  return result;
}
export function revise(
  selected: Candidate,
  change: PlanChange,
  snapshot: SeoulSnapshot,
): PlanResult {
  const request = { ...selected.request };
  if (change.requireToilet !== undefined)
    request.requireToilet = change.requireToilet;
  if (change.arriveBy !== undefined) request.arriveBy = change.arriveBy;
  if (change.budgetWon !== undefined) request.budgetWon = change.budgetWon;
  return calculate(request, snapshot, selected, change);
}
