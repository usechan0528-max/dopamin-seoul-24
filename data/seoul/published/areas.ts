import type { SeoulSnapshot } from "../../../src/types/seoul-data";

// 서울특별시, 실시간 도시데이터 서비스 업데이트 안내 (2025-09-12), 별첨 장소 목록.
// These records identify areas. They do not establish entrance, price or routing facts.
const sourceId = "seoul-citydata-2025-09-12";
export const publishedAreas: SeoulSnapshot = {
  id: "seoul-areas-2025-09-12",
  kind: "published",
  asOf: "2025-09-12",
  sources: [
    {
      id: sourceId,
      reference:
        "https://data.seoul.go.kr/together/notice/datasetNoticeView.do?bbsCd=10008&seq=27399e1302ead42db866fa14824c4c56",
      appliesOn: "2025-09-12",
      weekday: 5,
      checkedAt: "2026-11-27T23:10:58+09:00",
      status: "published",
    },
  ],
  places: [
    ["POI068", "성수카페거리"],
    ["POI025", "뚝섬역"],
    ["POI101", "서울숲공원"],
    ["POI015", "건대입구역"],
    ["POI109", "잠실종합운동장"],
    ["POI118", "잠실새내역"],
  ].map(([id, name]) => ({ id, name, kind: "area", sourceId })),
  legs: [],
  routes: [],
};
