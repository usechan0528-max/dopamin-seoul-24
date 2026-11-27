import type { SeoulSnapshot } from "../../../src/types/seoul-data";

const sourceId = "seoul-brewery-space";
const unknown = { value: null, sourceId, status: "unverified" } as const;

export const brewerySeongsu: SeoulSnapshot = {
  id: "seoul-brewery-seongsu-2026-11-28",
  kind: "published",
  asOf: "2026-11-28",
  sources: [{
    id: sourceId,
    reference: "https://www.seoulbrewery.com/217",
    checkedAt: "2026-11-27T15:17:39.324Z",
    appliesOn: "2026-11-28",
    weekday: 6,
    status: "published",
  }],
  places: [{
    id: "seoul-brewery-seongsu",
    name: "서울브루어리 성수",
    kind: "meal",
    sourceId,
    lastOrder: unknown,
    exitBy: unknown,
    costWon: null,
  }],
  legs: [],
  routes: [],
};
