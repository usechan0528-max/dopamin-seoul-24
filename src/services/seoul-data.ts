import { fixture } from "../../data/seoul/fixtures/boundary";
import { publishedAreas } from "../../data/seoul/published/areas";
import { courseSnapshot } from "../../data/seoul/published/seongsu-jamsil";
import { brewerySeongsu } from "../../data/seoul/published/brewery-seongsu";
import type { Hours, SeoulSnapshot } from "../types/seoul-data";

export const DEMO_SNAPSHOT_ID = fixture.id;
export const PUBLISHED_SNAPSHOT_ID = publishedAreas.id;
const day = 86_400_000;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function validDate(date: string) {
  const time = Date.parse(date + "T00:00:00Z");
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === date
  );
}
export function isSeoulTime(value: string) {
  return (
    typeof value === "string" &&
    validDate(value.slice(0, 10)) &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::00)?\+09:00$/.test(value)
  );
}
export function openingWindow(date: string, hours: Hours): [number, number] {
  if (!validDate(date) || !clock.test(hours.opens) || !clock.test(hours.closes))
    throw Error("Invalid operating hours");
  const start = Date.parse(date + "T" + hours.opens + ":00+09:00");
  const close = Date.parse(date + "T" + hours.closes + ":00+09:00");
  return [start, close < start ? close + day : close];
}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error("Invalid Seoul snapshot: " + message);
}
function ids(records: { id: string }[]) {
  const keys = new Set(records.map((row) => row.id));
  check(
    keys.size === records.length &&
      [...keys].every((id) => typeof id === "string" && id.trim()),
    "duplicate or empty id",
  );
  return keys;
}
export function normalizeSnapshot(input: SeoulSnapshot): SeoulSnapshot {
  const snapshot = structuredClone(input);
  check(
    snapshot.id &&
      validDate(snapshot.asOf) &&
      ["fixture", "published"].includes(snapshot.kind),
    "metadata",
  );
  const sources = ids(snapshot.sources);
  const places = ids(snapshot.places);
  const legs = new Map(snapshot.legs.map((leg) => [leg.id, leg]));
  ids(snapshot.legs);
  ids(snapshot.routes);
  for (const source of snapshot.sources) {
    check(
      source.reference.trim() &&
        validDate(source.appliesOn) &&
        Number.isFinite(Date.parse(source.checkedAt)) &&
        /(?:Z|[+-]\d\d:\d\d)$/.test(source.checkedAt) &&
        source.weekday === new Date(source.appliesOn + "T00:00Z").getUTCDay(),
      "source " + source.id,
    );
    check(
      snapshot.kind === "fixture"
        ? source.status === "fixture"
        : ["scheduled", "published", "field"].includes(source.status),
      "source status",
    );
  }
  for (const place of snapshot.places) {
    check(
      place.name.trim() &&
        ["area", "meal", "stop", "toilet", "event"].includes(place.kind) &&
        sources.has(place.sourceId),
      "place " + place.id,
    );
    if (place.hours) openingWindow(snapshot.asOf, place.hours);
    for (const fact of [
      place.entrance,
      place.entrancePhoto,
      place.mainRoad,
      place.lastOrder,
      place.exitBy,
    ]) {
      if (fact)
        check(
          sources.has(fact.sourceId) &&
            ["confirmed", "scheduled", "unverified"].includes(fact.status),
          "fact " + place.id,
        );
    }
    const photo = place.entrancePhoto?.value;
    if (photo != null) {
      const url = new URL(photo);
      check(["https:", "http:"].includes(url.protocol), "entrance photo URL");
    }
    if (place.lastOrder?.value != null)
      check(clock.test(place.lastOrder.value), "order time");
    if (place.exitBy?.value != null)
      check(clock.test(place.exitBy.value), "exit time");
    if (place.kind === "stop") check(place.direction?.trim(), "stop direction");
    if (place.costWon != null)
      check(
        Number.isSafeInteger(place.costWon) && place.costWon >= 0,
        "place cost",
      );
  }
  for (const leg of snapshot.legs) {
    check(
      places.has(leg.from) && places.has(leg.to) && sources.has(leg.sourceId),
      "leg " + leg.id,
    );
    check(["walk", "ride"].includes(leg.kind), "leg kind");
    for (const value of [leg.minutes, leg.costWon])
      check(
        value === null || (Number.isSafeInteger(value) && value >= 0),
        "leg quantity",
      );
    if (leg.kind === "ride") {
      const stop = snapshot.places.find((p) => p.id === leg.from);
      check(
        stop?.kind === "stop" &&
          leg.direction === stop.direction &&
          isSeoulTime(leg.departureAt ?? ""),
        "ride direction or time",
      );
    }
  }
  for (const route of snapshot.routes) {
    const path = route.legIds.map((id) => legs.get(id));
    check(
      sources.has(route.sourceId) &&
        path.length &&
        path.every((leg, i) => leg && (!i || path[i - 1]?.to === leg.from)),
      "disconnected route",
    );
    const visits = [path[0]?.from, ...path.map((leg) => leg?.to)];
    for (const [id, kind] of [
      [route.mealId, "meal"],
      [route.toiletId, "toilet"],
    ]) {
      if (id)
        check(
          visits.includes(id) &&
            snapshot.places.some((p) => p.id === id && p.kind === kind),
          "route stop",
        );
    }
    check(
      route.mealId &&
        [route.mealMinutes, route.strollMinutes].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ),
      "visit duration",
    );
  }
  return snapshot;
}

export async function loadSnapshot(
  id: string,
  fetchSnapshot?: (id: string) => Promise<SeoulSnapshot>,
): Promise<SeoulSnapshot> {
  const local = [publishedAreas, brewerySeongsu, courseSnapshot, fixture].find(
    (snapshot) => snapshot.id === id,
  );
  if (fetchSnapshot) {
    let remote: SeoulSnapshot | undefined;
    try {
      remote = await fetchSnapshot(id);
    } catch (error) {
      if (!local) throw error;
    }
    if (remote) {
      check(remote.id === id, "snapshot identity");
      return normalizeSnapshot(remote);
    }
  }
  if (!local) throw Error("Unknown Seoul snapshot: " + id);
  return normalizeSnapshot(local);
}
