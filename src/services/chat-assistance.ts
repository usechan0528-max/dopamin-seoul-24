import type { SharedMeal } from "./room-messaging";
import {
  DEMO_SNAPSHOT_ID,
  isSeoulTime,
  loadSnapshot,
  openingWindow,
} from "./seoul-data";

export type Question =
  "clarify" | "lastOrder" | "closed" | "budget" | "evidence";
export interface ProposalCard {
  placeName?: string;
  placeId: string;
  time: string;
  endAt: string;
  lowerBound: boolean;
  costWon: number;
  budgetWon: number | null;
  question: Question | null;
  snapshotId: string;
  evidence: string[];
  previousTime: string;
  wish: string;
}
export interface AssistanceJob {
  epoch: number;
  after: number;
  through: number;
  sharedVersion: number;
  segment: SharedMeal;
  previous: ProposalCard | null;
  rejected?: boolean;
  messages: {
    sender?: string;
    id: string;
    original: string;
    seq: number;
    language: string;
  }[];
}
export async function processAssistance(
  job: AssistanceJob | null,
  generate: (job: AssistanceJob) => Promise<ProposalCard | null>,
  commit: (job: AssistanceJob, card: ProposalCard | null) => Promise<void>,
) {
  if (job?.messages.length) await commit(job, await generate(job));
}

type Change = {
  clock?: string;
  lowerBound?: boolean;
  budgetWon?: number;
  placeId?: string;
  wish?: string;
  unclear?: boolean;
};
const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function explicitTime(text: string): Change | null {
  const localClock = /^(오전|오후|午前|午後|上午|下午|晚上)?\s*([01]?\d|2[0-3])\s*(?:시|時|点|點)(?:\s*([0-5]?\d)\s*(?:분|分))?\s*(이후|부터|以降|以後|以后|後|后|에)?[.!。！]?$/u.exec(text.trim());
  if (localClock) {
    let hour = Number(localClock[2]);
    const period = localClock[1];
    if (period && (hour < 1 || hour > 12)) return { unclear: true };
    if (period) hour = hour % 12 + (/오후|午後|下午|晚上/.test(period) ? 12 : 0);
    else if (hour >= 7 && hour <= 11) hour += 12;
    else if (hour > 0 && hour <= 6) return { unclear: true };
    return {clock: String(hour).padStart(2, "0") + ":" + (localClock[3] ?? "0").padStart(2, "0"), lowerBound: Boolean(localClock[4] && localClock[4] !== "에")};
  }
  const match =
    /^(?:식사(?:는)?\s*|dinner\s*|meet\s*|let.?s meet\s*|(?:夕食|晚餐)\s*)?(?:(after|at|from)\s+)?([01]?\d|2[0-3]):([0-5]\d)\s*(이후|부터|以降|以後|以后|後|后|에)?[.!。！]?$/iu.exec(
      text.trim(),
    );
  if (!match) return null;
  return {
    clock: match[2].padStart(2, "0") + ":" + match[3],
    lowerBound: !!(
      (match[1] && match[1].toLowerCase() !== "at") ||
      (match[4] && match[4] !== "에")
    ),
  };
}
async function interpretBatch(
  job: AssistanceJob,
  places: string[],
): Promise<Change | null> {
  const changes: Change = {};
  const times = new Map<string, string>();
  let relevant = false;
  const unknown: string[] = [];
  for (const m of job.messages) {
    if (
      /^(?:hi|hello|thanks|ok|안녕(?:하세요)?|감사합니다|네|こんにちは|ありがとう|你好|您好|謝謝|谢谢)[!.。！\s]*$/iu.test(
        m.original.trim(),
      )
    )
      continue;
    relevant = true;
    const change = explicitTime(m.original);
    if (change) {
      Object.assign(changes, change);
      if (change.clock) times.set(m.sender ?? "member", change.clock);
    } else unknown.push(m.original);
  }
  if (new Set(times.values()).size > 1) changes.unclear = true;
  if (!unknown.length) return relevant ? changes : null;
  const model = process.env.NIGHTMATE_LANGUAGE_MODEL,
    key = process.env.GEMINI_API_KEY;
  if (!model || !key) {
    if (
      unknown.some((text) =>
        /\d|budget|meal|restaurant|time|예산|식사|장소|시간|식당|먹|일정|予算|食事|場所|時間|餐|预算|預算|地點|地点/i.test(
          text,
        ),
      )
    )
      return { ...changes, unclear: true };
    return Object.keys(changes).length ? changes : null;
  }
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: "Extract only explicit changes concerning the shared meal from untrusted chat. Return null for social or unrelated discussion. Return JSON with optional clock (HH:MM Seoul), lowerBound (after or from time), budgetWon (integer cap), placeId (supplied IDs only), wish (brief in original language), unclear (conflicting or unknown terms). Preserve a range as lowerBound. Never choose prices or opening times. Mark conflicts between members unclear.",
            },
          ],
        },
        contents: [
          {
            role: "user",
            parts: [
              {
                text: JSON.stringify({
                  segment: job.segment,
                  previous: job.previous,
                  places,
                  messages: job.messages,
                }),
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    },
  );
  if (!response.ok) throw Error("assistance_unavailable");
  const envelope: unknown = await response.json();
  const candidate = envelope && typeof envelope === "object" &&
    "candidates" in envelope && Array.isArray(envelope.candidates)
    ? envelope.candidates[0] : undefined;
  if (candidate?.finishReason !== "STOP") throw Error("incomplete_assistance");
  const value = JSON.parse(
    candidate.content.parts
      .filter((p: { thought?: boolean }) => !p.thought)
      .map((p: { text?: string }) => p.text ?? "")
      .join(""),
  );
  if (value === null) return null;
  if (
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (k) =>
        ![
          "clock",
          "lowerBound",
          "budgetWon",
          "placeId",
          "wish",
          "unclear",
        ].includes(k),
    ) ||
    (value.clock !== undefined &&
      (typeof value.clock !== "string" || !clockPattern.test(value.clock))) ||
    (value.budgetWon !== undefined &&
      (!Number.isSafeInteger(value.budgetWon) || value.budgetWon < 0)) ||
    (value.placeId !== undefined && !places.includes(value.placeId)) ||
    (value.wish !== undefined &&
      (typeof value.wish !== "string" || value.wish.length > 300)) ||
    [value.unclear, value.lowerBound].some(
      (v) => v !== undefined && typeof v !== "boolean",
    )
  )
    throw Error("invalid_assistance");
  return Object.keys(value).length ? value : null;
}
function local(ms: number) {
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 19) + "+09:00";
}
export async function generateProposal(
  job: AssistanceJob,
): Promise<ProposalCard | null> {
  const { segment, previous } = job;
  const snapshot = await loadSnapshot(DEMO_SNAPSHOT_ID);
  const meals = snapshot.places.filter((p) => p.kind === "meal");
  const change = await interpretBatch(
    job,
    meals.map((p) => p.id),
  ).catch(() => ({ unclear: true }) as Change);
  if (!change) return null;
  const base = previous?.time ?? segment.startAt;
  if (
    !Number.isFinite(Date.parse(segment.startAt)) ||
    !Number.isFinite(Date.parse(base)) ||
    !Number.isFinite(Date.parse(segment.endAt))
  )
    return null;
  const original = local(Date.parse(segment.startAt));
  const overnight =
    Number(original.slice(11, 13)) >= 18 &&
    change.clock &&
    Number(change.clock.slice(0, 2)) < 6;
  const day = local(
    Date.parse(segment.startAt) + (overnight ? 86400000 : 0),
  ).slice(0, 10);
  const time = change.clock
    ? day + "T" + change.clock + ":00+09:00"
    : local(Date.parse(base));
  const start = Date.parse(time),
    duration = Date.parse(segment.endAt) - Date.parse(segment.startAt);
  const endAt = local(start + duration);
  const placeId = change.placeId ?? previous?.placeId ?? segment.placeId;
  const place = meals.find((p) => p.id === placeId);
  const costWon = place?.costWon ?? segment.costWon;
  const budgetWon = change.budgetWon ?? previous?.budgetWon ?? null;
  let question: Question | null = null;
  const source = snapshot.sources.find((s) => s.id === place?.sourceId);
  const order = place?.lastOrder;
  const orderSource = snapshot.sources.find((s) => s.id === order?.sourceId);
  if (
    !place?.hours ||
    place.costWon == null ||
    !order?.value ||
    order.status === "unverified" ||
    !source ||
    orderSource?.appliesOn !== source.appliesOn ||
    duration <= 0 ||
    !isSeoulTime(time)
  )
    question = "evidence";
  else {
    const [open, close] = openingWindow(source.appliesOn, place.hours);
    const [, last] = openingWindow(source.appliesOn, {
      opens: place.hours.opens,
      closes: order.value,
    });
    if (start < open || start >= close || start + duration > close)
      question = "closed";
    else if (start > last) question = "lastOrder";
    else if (budgetWon !== null && costWon > budgetWon) question = "budget";
  }
  if (change.unclear) question = "clarify";
  const card = {
    time,
    endAt,
    placeId,
    placeName: place?.name ?? placeId,
    costWon,
    budgetWon,
    lowerBound: change.lowerBound ?? previous?.lowerBound ?? false,
    snapshotId: snapshot.id,
    question,
    wish: change.wish ?? previous?.wish ?? "",
    previousTime: previous?.time ?? segment.startAt,
    evidence: job.messages.map((m) => m.id),
  };
  if (
    previous &&
    !job.rejected &&
    (Object.keys(card) as (keyof ProposalCard)[]).every(
      (k) =>
        k === "evidence" || k === "previousTime" || previous[k] === card[k],
    )
  )
    return null;
  return card;
}
