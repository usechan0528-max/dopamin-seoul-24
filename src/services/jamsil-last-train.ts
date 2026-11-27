import { seongsuConnection } from "../../data/seoul/published/seongsu-connection";
import { validDate } from "./seoul-data";

// Selected columns from one edition of the Seoul Metro operating timetable.
// Times retain service-day hours (e.g. 24:13:29) until the two stops are matched.
interface TimetableRow {
  line: string;
  station: string;
  direction: string;
  day: string;
  train: string;
  terminal: string;
  departure: string;
  arrival: string;
}
export interface Timetable {
  source: { reference: string; validFrom: string | null; validThrough: string | null };
  // Official service calendar designation for this particular date (including holidays).
  serviceDate: string | null;
  serviceDay: "SAT" | "END" | "DAY" | null;
  // Both stations' full operating-day records for this edition have been imported.
  complete: boolean;
  rows: readonly TimetableRow[];
}

const published: Timetable = {
  source: {
    reference: "https://data.seoul.go.kr/dataList/OA-22522/L/1/datasetView.do",
    validFrom: null,
    validThrough: null,
  },
  serviceDate: null, serviceDay: null, complete: false, rows: [],
};

interface ScheduledTrip {
  train: string;
  terminal: string;
  departureAt: string;
  arrivalAt: string;
}
const shortTurns = new Set(["뚝섬", "성수", "건대입구", "구의", "강변", "잠실나루"]);

function scheduledAt(date: string, clock: string) {
  if (!/^(?:[01]\d|2[0-5]):[0-5]\d:[0-5]\d$/.test(clock)) return null;
  const hours = Number(clock.slice(0, 2));
  const calendarDate = hours < 24 ? date :
    new Date(Date.parse(date + "T00:00:00Z") + 86_400_000).toISOString().slice(0, 10);
  return calendarDate + "T" + String(hours % 24).padStart(2, "0") + clock.slice(2) + "+09:00";
}

export function loadJamsilLastTrain(serviceDate: string, table: Timetable = published) {
  // The station tables give separate train numbers on either side of Seongsu.
  // Publish the scheduled connection only for the Saturday we checked.
  if (table === published && serviceDate === seongsuConnection.serviceDate) {
    return seongsuConnection;
  }
  const { source } = table;
  const segment = { line: "2", from: "뚝섬", to: "잠실", direction: "IN", serviceDate, source };
  const unknown = { ...segment, status: "unverified" as const, trip: null };
  if (!validDate(serviceDate) || new Date(serviceDate + "T00:00:00Z").getUTCDay() !== 6 ||
      table.serviceDate !== serviceDate || table.serviceDay !== "SAT" || !table.complete ||
      !source.reference.trim() || !source.validFrom || !validDate(source.validFrom) ||
      !source.validThrough || !validDate(source.validThrough) ||
      serviceDate < source.validFrom || serviceDate > source.validThrough) return unknown;

  const rows = table.rows.filter(row => row.line === "2" && row.day === "SAT" && row.direction === "IN");
  const arrivals = rows.filter(row => row.station === "잠실");
  let last: ScheduledTrip | null = null;
  for (const departure of rows.filter(row => row.station === "뚝섬")) {
    const { train, terminal } = departure;
    if (shortTurns.has(terminal)) continue;
    if (!train.trim() || !terminal.trim()) return unknown;
    const matches = arrivals.filter(row => row.train === train && row.terminal === terminal);
    if (matches.length !== 1) return unknown;
    const departureAt = scheduledAt(serviceDate, departure.departure);
    const arrivalAt = scheduledAt(serviceDate, matches[0].arrival);
    if (!departureAt || !arrivalAt || arrivalAt <= departureAt) return unknown;
    if (!last || departureAt > last.departureAt) last = { train, terminal, departureAt, arrivalAt };
  }
  return last ? { ...segment, status: "scheduled" as const, trip: last } : unknown;
}
