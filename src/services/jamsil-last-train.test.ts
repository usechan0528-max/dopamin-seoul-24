import { expect, it } from "vitest";
import { loadJamsilLastTrain, type Timetable } from "./jamsil-last-train";

const saturday = "2026-11-28";
const departure = { line: "2", station: "뚝섬", direction: "IN", day: "SAT",
  train: "test-17", terminal: "잠실", departure: "23:58:01", arrival: "" };
const arrival = { ...departure, station: "잠실", departure: "", arrival: "24:13:29" };
const table: Timetable = {
  source: { reference: "test fixture", validFrom: saturday, validThrough: saturday },
  serviceDate: saturday, serviceDay: "SAT", complete: true, rows: [arrival, departure],
};
it("selects the latest through train by departure and retains seconds, source and service date", () => {
  const rows = [...table.rows, { ...departure, train: "early", departure: "23:40:03" },
    { ...arrival, train: "early", arrival: "23:58:09" }];
  expect(loadJamsilLastTrain(saturday, { ...table, rows })).toMatchObject({
    status: "scheduled", source: table.source, serviceDate: saturday,
    trip: { train: departure.train, departureAt: saturday + "T23:58:01+09:00",
      arrivalAt: "2026-11-29T00:13:29+09:00" },
  });
});
it("dates both stops on Sunday for a departure after midnight", () => {
  expect(loadJamsilLastTrain(saturday, { ...table, rows: [
    { ...departure, departure: "24:01:02" }, arrival,
  ] }).trip?.departureAt).toBe("2026-11-29T00:01:02+09:00");
});
it.each([
  ["opposite direction", table.rows.map(r => ({ ...r, direction: "OUT" }))],
  ["different train", [departure, { ...arrival, train: "other" }]],
  ["short turn", [ { ...departure, terminal: "성수" }, { ...arrival, terminal: "성수" } ]],
  ["holiday row", [departure, { ...arrival, day: "END" }]],
  ["different line", [departure, { ...arrival, line: "8" }]],
  ["reversed times", [departure, { ...arrival, arrival: "00:13:29" }]],
] as const)("keeps %s unverified", (_, rows) => {
  expect(loadJamsilLastTrain(saturday, { ...table, rows }).trip).toBeNull();
});
it.each([null, "2026-11-27"])("requires a known applicable end date (%s)", validThrough => {
  expect(loadJamsilLastTrain(saturday, { ...table, source: { ...table.source, validThrough } }).status).toBe("unverified");
});
it("requires Saturday service, complete coverage and official visit-date evidence", () => {
  expect(loadJamsilLastTrain("2026-11-29", table).trip).toBeNull();
  expect(loadJamsilLastTrain(saturday, { ...table, serviceDay: "END" }).trip).toBeNull();
  expect(loadJamsilLastTrain(saturday, { ...table, complete: false }).trip).toBeNull();
  expect(loadJamsilLastTrain("2026-12-05")).toMatchObject({ status: "unverified", trip: null });
});

it("ignores a later short turn when a through train is verified", () => {
  const shortTurn = { ...departure, train: "short", terminal: "성수", departure: "24:05:00" };
  const rows = [...table.rows, shortTurn];
  expect(loadJamsilLastTrain(saturday, { ...table, rows }).trip?.train).toBe(departure.train);
});
it("withholds the last train if an unpaired departure's terminal is unidentified", () => {
  const unidentified = { ...departure, train: "unknown", terminal: "미상" };
  expect(loadJamsilLastTrain(saturday, { ...table, rows: [...table.rows, unidentified] }).trip).toBeNull();
});
it.each([{ validFrom: null }, { validFrom: "2026-11-31" }, { validFrom: "2026-11-29" }, { reference: " " }])(
  "rejects incomplete or inapplicable provenance %o", patch => {
    expect(loadJamsilLastTrain(saturday, { ...table, source: { ...table.source, ...patch } }).trip).toBeNull();
  },
);
