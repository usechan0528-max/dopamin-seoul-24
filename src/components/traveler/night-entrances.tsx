import type { Locale } from "./labels";

const copy = {
  ko: {
    title: "성수 야간 동선 · 입구와 보행시간",
    venue: "능동미나리 성수점 입구",
    door: "야간 출입문과 층은 미확인입니다.",
    park: "서울숲 공원 문",
    gate: "일반 구역은 24시간 개방합니다. 당일 통제 여부는 확인되지 않았습니다. 산책에 사용할 문 번호와 해당 문의 야간 개방 여부는 미확인입니다.",
    station: "뚝섬역 8번 출구",
    walk: "8번 출구에서 서울숲까지 도보 약 10분입니다.",
    back: "공원 문에서 8번 출구까지의 야간 보행시간은 미측정입니다. 공원 문에서 승강장까지의 시간도 미측정입니다.",
  },
  en: {
    title: "Seongsu at night · Entrances and walking times",
    venue: "Neungdong Minari Seongsu entrance",
    door: "The door and floor used at night are unconfirmed.",
    park: "Seoul Forest gate",
    gate: "General park areas are open 24 hours. Closures on the day, the gate number for this walk and its opening hours at night are unconfirmed.",
    station: "Ttukseom Station Exit 8",
    walk: "From Exit 8 to Seoul Forest, allow about 10 minutes on foot.",
    back: "The night walk from the park gate to Exit 8 has not been measured. The time from the gate to the platform is also unmeasured.",
  },
  ja: {
    title: "聖水の夜間ルート · 入口と徒歩時間",
    venue: "ヌンドンミナリ聖水店の入口",
    door: "夜間に利用できる入口と階は未確認です。",
    park: "ソウルの森の公園ゲート",
    gate: "一般区域は24時間開放されています。当日の通行規制、散策に使うゲート番号とその夜間開放状況は未確認です。",
    station: "トゥクソム駅8番出口",
    walk: "8番出口からソウルの森まで徒歩約10分です。",
    back: "公園ゲートから8番出口までの夜間の徒歩時間と、ゲートからホームまでの所要時間はどちらも未計測です。",
  },
  "zh-CN": {
    title: "圣水夜间路线 · 入口与步行时间",
    venue: "陵洞水芹圣水店入口",
    door: "夜间使用的入口和楼层尚未确认。",
    park: "首尔林公园大门",
    gate: "公园一般区域全天24小时开放。当天的通行限制、散步所用的大门编号及该门夜间是否开放尚未确认。",
    station: "纛岛站8号出口",
    walk: "从8号出口步行到首尔林约需10分钟。",
    back: "夜间从公园大门步行到8号出口的时间尚未测量。从大门到站台的时间也尚未测量。",
  },
  "zh-TW": {
    title: "聖水夜間路線 · 入口與步行時間",
    venue: "陵洞水芹聖水店入口",
    door: "夜間使用的入口和樓層尚未確認。",
    park: "首爾林公園大門",
    gate: "公園一般區域全天24小時開放。當天的通行限制、散步所用的大門編號及該門夜間是否開放尚未確認。",
    station: "纛島站8號出口",
    walk: "從8號出口步行到首爾林約需10分鐘。",
    back: "夜間從公園大門步行到8號出口的時間尚未測量。從大門到月台的時間也尚未測量。",
  },
};

export function NightEntrances({ locale }: { locale: Locale }) {
  const text = copy[locale];
  return (
    <section lang={locale}>
      <h2>{text.title}</h2>
      <dl>
        <dt>{text.venue}</dt>
        <dd>{text.door} <a href="https://place.map.kakao.com/134670855">KakaoMap</a></dd>
        <dt>{text.park}</dt>
        <dd>{text.gate}</dd>
        <dt>{text.station}</dt>
        <dd><a href="https://parks.seoul.go.kr/park/detailView.do?pIdx=5">{text.walk}</a> · <time dateTime="2026-11-28">2026-11-28</time></dd>
        <dd>{text.back}</dd>
      </dl>
    </section>
  );
}
