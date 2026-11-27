import { planVisits, readFeedbackSignals } from "./feedback";
import { seongsuJamsil } from "../data/seoul/published/seongsu-jamsil";
import { plan, revise } from "../src/lib/itinerary-engine";
import { isLanguageLocale } from "../src/types/language";
import { interpret, toPlanRequest } from "../src/services/language-input";
import {
  DEMO_SNAPSHOT_ID,
  PUBLISHED_SNAPSHOT_ID,
  loadSnapshot,
  validDate,
} from "../src/services/seoul-data";
import type { Env } from "./env";

import type { PlanState, PrivatePlan, SavedCourse, SavedCourseState } from "@/types/private-plan";
export type { PrivatePlan } from "@/types/private-plan";
type Action = "create" | "restore" | "revision" | "selection";
type Auth = { db: Env["DB"]; owner: string };
type Body = Record<string, unknown>;

class PlanError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
function fail(status: number, code: string): never {
  throw new PlanError(status, code);
}
function uuid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    fail(400, "invalid_id");
  return value.toLowerCase();
}
async function readBody(request: Request): Promise<Body> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body))
    fail(400, "invalid_body");
  return body as Body;
}
async function restore({ db, owner }: Auth, id: string): Promise<PrivatePlan | SavedCourse> {
  const row = await db
    .prepare(
      "SELECT state,version FROM private_plans WHERE id=? AND owner_id=?",
    )
    .bind(id, owner)
    .first<{ state: string; version: number }>();
  if (!row) fail(404, "not_found");
  return { ...JSON.parse(row.state), id, version: row.version };
}
async function priorWrite(
  { db, owner }: Auth,
  requestId: string,
  id: string | null,
  base: number,
) {
  const row = await db
    .prepare(
      `SELECT plan_id,base_version,version,state FROM private_plan_versions
    WHERE owner_id=? AND request_id=?`,
    )
    .bind(owner, requestId)
    .first<{
      plan_id: string;
      base_version: number;
      version: number;
      state: string;
    }>();
  if (!row) return null;
  if (row.base_version !== base || (id && row.plan_id !== id))
    fail(409, "request_id_reused");
  return { ...JSON.parse(row.state), id: row.plan_id, version: row.version };
}

async function save(
  auth: Auth,
  id: string | null,
  requestId: string,
  base: number,
  state: PlanState | SavedCourseState,
) {
  const { db, owner } = auth;
  const target = id ?? crypto.randomUUID();
  const json = JSON.stringify(state);
  const writes: ReturnType<Env["DB"]["prepare"]>[] = [];
  if (!id) {
    writes.push(
      db
        .prepare(
          `INSERT INTO private_plans (id,owner_id,version,state)
      SELECT ?,?,1,? WHERE NOT EXISTS (
        SELECT 1 FROM private_plan_versions WHERE owner_id=? AND request_id=?)`,
        )
        .bind(target, owner, json, owner, requestId),
    );
  }
  // Only the current version may append. The migration trigger advances the head
  // in this same transaction, and unique request IDs serialize concurrent retries.
  writes.push(
    db
      .prepare(
        `INSERT INTO private_plan_versions
    (plan_id,owner_id,request_id,base_version,version,state)
    SELECT id,owner_id,?3,?4,?4+1,?5 FROM private_plans
    WHERE id=?1 AND owner_id=?2 AND version=?6
    ON CONFLICT DO NOTHING`,
      )
      .bind(target, owner, requestId, base, json, id ? base : 1),
  );
  await db.batch(writes);
  const saved = await priorWrite(auth, requestId, id, base);
  if (saved) return response(saved);
  const latest = await restore(auth, target);
  // The head did not move, so the preserve_completed_visits trigger ignored the
  // append: the new state changes a segment the traveler already completed.
  return response(
    {
      code:
        id && latest.version === base
          ? "completed_segment_changed"
          : "version_conflict",
      currentVersion: latest.version,
    },
    409,
  );
}
function response(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function handle(
  request: Request,
  auth: Auth,
  action: Action,
  planId?: string,
) {
  const id = action === "create" ? null : uuid(planId);
  if (action === "restore") return response(await restore(auth, id!));

  const body = await readBody(request);
  const requestId = uuid(body.requestId);
  const base = action === "create" ? 0 : body.baseVersion;
  if (
    typeof base !== "number" ||
    !Number.isSafeInteger(base) ||
    base > 2_147_483_647 ||
    (id && base < 1)
  )
    fail(400, "invalid_version");
  const replay = await priorWrite(auth, requestId, id, base);
  if (replay) return response(replay);
  const existing = id ? await restore(auth, id) : null;
  if (existing && base !== existing.version) {
    // A concurrent identical request may have committed between our two reads.
    const committed = await priorWrite(auth, requestId, id, base);
    return committed
      ? response(committed)
      : response(
          { code: "version_conflict", currentVersion: existing.version },
          409,
        );
  }

  if (existing && "courseDate" in existing) fail(409, "saved_course");
  if (action === "create" && body.courseId !== undefined) {
    const { courseId, seoulDate, mealTime, mealMinutes } = body;
    if (courseId !== seongsuJamsil.id || typeof seoulDate !== "string" || !validDate(seoulDate) ||
        typeof mealTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(mealTime) ||
        typeof mealMinutes !== "number" || ![30, 60, 90].includes(mealMinutes))
      fail(400, "invalid_course");
    const startAt = seoulDate + "T" + mealTime + ":00+09:00";
    const endAt = new Date(Date.parse(startAt) + mealMinutes * 60_000).toISOString();
    return save(auth, null, requestId, 0, {
      snapshotId: courseId, courseDate: seoulDate,
      meal: { id: "course-meal", kind: "meal", to: seongsuJamsil.stops[0].placeId, startAt, endAt, costWon: null },
    });
  }
  let state: PlanState;
  if (action === "selection" && existing) {
    const selected = existing.result.candidates.find(
      (candidate) => candidate.id === body.candidateId,
    );
    if (!selected) fail(400, "unknown_candidate");
    state = {
      snapshotId: existing.snapshotId,
      input: existing.input,
      request: selected.request,
      result: existing.result,
      selected,
    };
  } else {
    if (
      typeof body.text !== "string" ||
      !body.text.trim() ||
      body.text.length > 8000 ||
      !isLanguageLocale(body.locale)
    ) {
      fail(400, "invalid_input");
    }
    if (existing && !existing.selected) fail(409, "selection_required");
    const snapshotId =
      existing?.snapshotId ?? body.snapshotId ?? DEMO_SNAPSHOT_ID;
    if (snapshotId !== DEMO_SNAPSHOT_ID && snapshotId !== PUBLISHED_SNAPSHOT_ID && snapshotId !== seongsuJamsil.id)
      fail(400, "unknown_snapshot");
    const snapshot = await loadSnapshot(snapshotId);
    const seoulDate =
      body.seoulDate ?? existing?.request.startAt.slice(0, 10) ?? snapshot.asOf;
    if (typeof seoulDate !== "string" || !validDate(seoulDate))
      fail(400, "invalid_date");
    const aliases: Record<string, string[]> = {
      seongsu: ["성수", "Seongsu", "聖水", "圣水", "ソンス"],
      jamsil: ["잠실", "Jamsil", "蚕室", "蠶室", "チャムシル"],
    };
    const selectedMealId = existing?.selected?.segments.find(
      (segment) => segment.kind === "meal",
    )?.from;
    const interpreted = await interpret(body.text, {
      locale: body.locale,
      seoulDate,
      places: snapshot.places.map((place) => ({
        id: place.id,
        names: [place.name, place.id, ...(aliases[place.id] ?? [])],
      })),
      ...(selectedMealId ? { selectedMealId } : {}),
      mode: existing ? "change" : "plan",
    });
    if (interpreted.kind === "clarification") return response(interpreted);
    if (interpreted.kind === "error") return response(interpreted, 503);
    if (!existing && interpreted.kind === "plan") {
      const conditions = toPlanRequest(interpreted);
      state = {
        snapshotId,
        input: interpreted,
        request: conditions,
        result: plan(
          conditions,
          snapshot,
          body.useFeedback === false
            ? undefined
            : await readFeedbackSignals(auth.db, auth.owner),
          seoulDate,
        ),
        selected: null,
      };
    } else if (existing?.selected && interpreted.kind === "change") {
      const visits = await planVisits(auth.db, auth.owner, existing.id);
      const completedSegmentIds = [
        ...new Set<string>([
          ...existing.selected.completedSegmentIds,
          ...visits.map((row) => row.segment_id),
        ]),
      ];
      state = {
        snapshotId,
        input: existing.input,
        request: existing.request,
        result: revise(
          { ...existing.selected, completedSegmentIds },
          interpreted.change,
          snapshot,
        ),
        selected: existing.selected,
      };
    } else fail(422, "unexpected_intent");
  }
  return save(auth, id, requestId, base, state);
}

export async function planRoutes(
  request: Request,
  env: Env,
  owner: string,
): Promise<Response | null> {
  const match =
    /^\/api\/plans(?:\/([^/]+)(?:\/(revisions|selections))?)?\/?$/.exec(
      new URL(request.url).pathname,
    );
  if (!match) return null;
  const [, id, operation] = match;
  const action: Action = !id
    ? "create"
    : !operation
      ? "restore"
      : operation === "revisions"
        ? "revision"
        : "selection";
  if (request.method !== (action === "restore" ? "GET" : "POST"))
    return response({ code: "method_not_allowed" }, 405);
  try {
    return await handle(request, { db: env.DB, owner }, action, id);
  } catch (error) {
    if (error instanceof PlanError)
      return response({ code: error.code }, error.status);
    return response({ code: "service_unavailable" }, 503);
  }
}
