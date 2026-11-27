// Regular Saturday timetable, checked for 2026-11-28 only. The station schedule
// lists later Ttukseom departures at 23:51 and 23:59, after the last connection.
// Source links in docs/성수-잠실-야간동선-조사.md resolve each train separately.
export const seongsuConnection = {
  line: "2", from: "뚝섬", to: "잠실", direction: "IN", serviceDate: "2026-11-28",
  source: {
    reference: "https://www.seoulmetro.co.kr/kr/cyberStation.do?menuIdx=538",
    validFrom: "2026-11-28", validThrough: "2026-11-28",
  },
  status: "connection", trip: null,
  connection: {
    first: { train: "2416", departure: "23:40", arrival: "23:41" },
    onward: { train: "2436", terminal: "삼성", departure: "23:42", arrival: "23:53" },
    earlier: { train: "2414", departure: "23:30", arrival: "23:31" },
  },
} as const;
