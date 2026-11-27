import type { Place, SeoulSnapshot } from "../types/seoul-data";
import { openingWindow } from "../services/seoul-data";

export function checkVisit(
  place: Place,
  start: number,
  durationMinutes: number,
  snapshot: SeoulSnapshot,
): "missing-evidence" | "closed" | "last-order" | undefined {
  if (!place.hours || place.costWon == null ||
      !Number.isSafeInteger(place.costWon) || place.costWon < 0)
    return "missing-evidence";
  const source = snapshot.sources.find((s) => s.id === place.sourceId);
  if (!source) return "missing-evidence";
  const [opens, closes] = openingWindow(source.appliesOn, place.hours);
  const end = start + durationMinutes * 60_000;
  if (start < opens || start >= closes || end > closes)
    return "closed";
  if (place.kind === "meal") {
    const hours = place.hours;
    const cutoff = (fact: Place["lastOrder"]) => {
      if (!fact?.value || fact.status === "unverified") return undefined;
      const evidence = snapshot.sources.find((s) => s.id === fact.sourceId);
      if (evidence?.appliesOn !== source.appliesOn) return undefined;
      const [, time] = openingWindow(source.appliesOn, {
        opens: hours.opens,
        closes: fact.value,
      });
      return time <= closes ? time : undefined;
    };
    const lastOrder = cutoff(place.lastOrder);
    const exitBy = cutoff(place.exitBy);
    if (lastOrder === undefined || exitBy === undefined || lastOrder > exitBy)
      return "missing-evidence";
    if (start >= exitBy || end > exitBy) return "closed";
    if (start > lastOrder) return "last-order";
  }
}
