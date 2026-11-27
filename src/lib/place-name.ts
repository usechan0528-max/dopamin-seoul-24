import type { Locale } from "@/components/traveler/labels";

const names: Record<string, Record<Exclude<Locale, "ko">, string>> = {
  "neungdong-minari-seongsu": { en: "Neungdong Minari Seongsu", ja: "ヌンドンミナリ聖水店", "zh-CN": "陵洞水芹圣水店", "zh-TW": "陵洞水芹聖水店" },
  "seoul-brewery-seongsu": { en: "Seoul Brewery Seongsu", ja: "ソウルブルワリー聖水", "zh-CN": "首尔啤酒厂圣水店", "zh-TW": "首爾啤酒廠聖水店" },
  "seoul-forest": { en: "Seoul Forest", ja: "ソウルの森", "zh-CN": "首尔林", "zh-TW": "首爾林" },
  "ttukseom-line-2": { en: "Ttukseom Station, Line 2", ja: "トゥクソム駅（2号線）", "zh-CN": "纛岛站（2号线）", "zh-TW": "纛島站（2號線）" },
  "jamsil-line-2": { en: "Jamsil Station, Line 2", ja: "蚕室駅（2号線）", "zh-CN": "蚕室站（2号线）", "zh-TW": "蠶室站（2號線）" },
  meal: { en: "Demo restaurant A", ja: "デモ食堂 A", "zh-CN": "演示餐厅 A", "zh-TW": "示範餐廳 A" },
  bistro: { en: "Demo restaurant B", ja: "デモ食堂 B", "zh-CN": "演示餐厅 B", "zh-TW": "示範餐廳 B" },
  seongsu: { en: "Demo departure point in Seongsu", ja: "デモ出発地点（聖水）", "zh-CN": "演示起点（圣水）", "zh-TW": "示範起點（聖水）" },
  jamsil: { en: "Demo destination in Jamsil", ja: "デモ到着地点（蚕室）", "zh-CN": "演示终点（蚕室）", "zh-TW": "示範終點（蠶室）" },
  toilet: { en: "Demo restroom", ja: "デモトイレ", "zh-CN": "演示洗手间", "zh-TW": "示範洗手間" },
  platform: { en: "Demo stop toward Jamsil", ja: "デモ停留所（蚕室方面）", "zh-CN": "演示车站（往蚕室）", "zh-TW": "示範車站（往蠶室）" },
  opposite: { en: "Demo stop toward Seongsu", ja: "デモ停留所（聖水方面）", "zh-CN": "演示车站（往圣水）", "zh-TW": "示範車站（往聖水）" },
  POI068: { en: "Seongsu Café Street", ja: "聖水カフェ通り", "zh-CN": "圣水咖啡街", "zh-TW": "聖水咖啡街" },
  POI025: { en: "Ttukseom Station", ja: "トゥクソム駅", "zh-CN": "纛岛站", "zh-TW": "纛島站" },
  POI101: { en: "Seoul Forest Park", ja: "ソウルの森公園", "zh-CN": "首尔林公园", "zh-TW": "首爾林公園" },
  POI015: { en: "Konkuk University Station", ja: "建大入口駅", "zh-CN": "建大入口站", "zh-TW": "建大入口站" },
  POI109: { en: "Jamsil Sports Complex", ja: "蚕室総合運動場", "zh-CN": "蚕室综合运动场", "zh-TW": "蠶室綜合運動場" },
  POI118: { en: "Jamsilsaenae Station", ja: "蚕室セネ駅", "zh-CN": "蚕室新内站", "zh-TW": "蠶室新內站" },
};

export function placeName(locale: Locale, id: string, original?: string) {
  return (locale !== "ko" && names[id]?.[locale]) || original || id;
}

export function matchesPlaceName(place: { id: string; name: string }, supplied: string) {
  const normalize = (text: string) => text.normalize("NFKC").trim().toLowerCase();
  const target = normalize(supplied);
  return [place.id, place.name, ...Object.values(names[place.id] ?? {})]
    .some(name => normalize(name) === target);
}
