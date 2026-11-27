import type { SeoulSnapshot } from "../../../src/types/seoul-data";
import type { Place, Source } from "../../../src/types/seoul-data";
import { publishedAreas } from "./areas";

// Kakao place IDs checked against the Korean place names and districts, 2026-11-28.
export const seongsuJamsil = {
  id: "seongsu-jamsil-2026-11-28",
  startPlaceId: "seongsu",
  destinationId: "jamsil",
  checkedOn: "2026-11-28",
  areaSource: publishedAreas.sources[0].reference,
  stops: [
    {
      placeId: "neungdong-minari-seongsu",
      name: "능동미나리 성수점",
      kakaoId: "134670855",
      latitude: 37.54276077,
      longitude: 127.05395304,
      address: "서울 성동구 연무장길 42",
      addressTranslations: { en: "42 Yeonmujang-gil, Seongdong-gu, Seoul", ja: "ソウル市城東区演武場キル42", "zh-CN": "首尔市城东区演武场街42", "zh-TW": "首爾市城東區演武場街42" },
      detail: "mealStop",
      source: "https://place.map.kakao.com/134670855",
    },
    {
      placeId: "seoul-forest",
      name: "서울숲",
      areaId: "POI101",
      kakaoId: "11331488",
      latitude: 37.545185,
      longitude: 127.039276,
      address: "서울 성동구 성수동1가 678-1",
      addressTranslations: { en: "678-1 Seongsu-dong 1-ga, Seongdong-gu, Seoul", ja: "ソウル市城東区聖水洞1街678-1", "zh-CN": "首尔市城东区圣水洞1街678-1", "zh-TW": "首爾市城東區聖水洞1街678-1" },
      detail: "forestStop",
      source: "https://parks.seoul.go.kr/park/detailView.do?pIdx=5",
    },
    {
      placeId: "ttukseom-line-2",
      name: "뚝섬역 2호선",
      areaId: "POI025",
      kakaoId: "21160627",
      latitude: 37.547222,
      longitude: 127.047306,
      address: "서울 성동구 성수동1가 656-745",
      addressTranslations: { en: "656-745 Seongsu-dong 1-ga, Seongdong-gu, Seoul", ja: "ソウル市城東区聖水洞1街656-745", "zh-CN": "首尔市城东区圣水洞1街656-745", "zh-TW": "首爾市城東區聖水洞1街656-745" },
      detail: "boardStop",
      source: "https://data.seoul.go.kr/dataList/OA-22522/L/1/datasetView.do",
    },
    {
      placeId: "jamsil-line-2",
      name: "잠실역 2호선",
      kakaoId: "21160809",
      latitude: 37.513262,
      longitude: 127.100159,
      address: "서울 송파구 신천동 8",
      addressTranslations: { en: "8 Sincheon-dong, Songpa-gu, Seoul", ja: "ソウル市松坡区新川洞8", "zh-CN": "首尔市松坡区新川洞8", "zh-TW": "首爾市松坡區新川洞8" },
      detail: "arrivalStop",
      source: "https://data.seoul.go.kr/dataList/OA-22522/L/1/datasetView.do",
    },
  ],
} as const;

const stationSource = {
  id: "jamsil-line-2",
  reference: "https://place.map.kakao.com/21160809",
  appliesOn: seongsuJamsil.checkedOn,
  checkedAt: "2026-11-28T00:00:00+09:00",
  weekday: 6,
  status: "published",
} as const;

const mealStop = seongsuJamsil.stops[0];
const mealSource: Source = {
  ...stationSource, id: mealStop.placeId, reference: mealStop.source,
};
const meal: Place = {
  id: mealStop.placeId, name: mealStop.name, kind: "meal", sourceId: mealSource.id,
  hours: { opens: "09:00", closes: "00:00" },
  lastOrder: { value: "23:30", status: "scheduled", sourceId: mealSource.id },
  // Last seating use for this plan is bounded by the published business close.
  exitBy: { value: "00:00", status: "scheduled", sourceId: mealSource.id },
  costWon: null,
};

export const courseSnapshot: SeoulSnapshot = {
  id: seongsuJamsil.id,
  asOf: seongsuJamsil.checkedOn,
  kind: "published",
  sources: [...publishedAreas.sources, mealSource, stationSource],
  places: [
    ...publishedAreas.places.filter((p) => p.id === "POI101" || p.id === "POI025"),
    { ...publishedAreas.places.find((p) => p.id === "POI068")!, id: seongsuJamsil.startPlaceId },
    meal,
    { id: seongsuJamsil.destinationId, name: "잠실역", kind: "area", sourceId: stationSource.id },
  ],
  // Timed legs require verified fares, operating windows and a dated train.
  legs: [],
  routes: [],
};
