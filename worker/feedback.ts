import type { Env } from "./env";

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const columns = "segment_id, rating, reason, note";
type Visit = {
  segment_id: string;
  rating: number | null;
  reason: string | null;
  note: string | null;
};
const segmentKinds: Record<string, string[]> = {
  stroll: ["stroll"],
  long_walk: ["walk", "ride"],
  wait: ["meal"],
};

function reply(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "cache-control": "private, no-store" },
  });
}

export async function readFeedbackSignals(db: Env["DB"], owner: string) {
  try {
    const row = await db
      .prepare(
        `SELECT
      EXISTS(SELECT 1 FROM visit_feedback WHERE owner_id=?1 AND reason='stroll' AND rating>=4) AS stroll,
      EXISTS(SELECT 1 FROM visit_feedback WHERE owner_id=?1 AND reason='long_walk' AND rating<=2) AS shortWalk`,
      )
      .bind(owner)
      .first<{ stroll: number; shortWalk: number }>();
    return { stroll: Boolean(row?.stroll), shortWalk: Boolean(row?.shortWalk) };
  } catch {
    return undefined;
  }
}

export async function planVisits(db: Env["DB"], owner: string, id: string) {
  const rows = await db
    .prepare(
      "SELECT " +
        columns +
        " FROM visit_feedback WHERE plan_id=? AND owner_id=?",
    )
    .bind(id, owner)
    .all<Visit>();
  return rows.results;
}

export async function feedbackRoutes(
  request: Request,
  env: Env,
  owner: string,
): Promise<Response | null> {
  const path = /^\/api\/plans\/([^/]+)\/feedback\/?$/.exec(
    new URL(request.url).pathname,
  );
  if (!path) return null;
  const id = path[1].toLowerCase();
  if (!uuid.test(id)) return reply({ code: "invalid_id" }, 400);
  const db = env.DB;
  if (request.method === "GET")
    return reply({ visits: await planVisits(db, owner, id) });
  if (request.method !== "POST")
    return reply({ code: "method_not_allowed" }, 405);
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (
    !body ||
    typeof body.action !== "string" ||
    !["save", "delete", "complete"].includes(body.action) ||
    typeof body.baseVersion !== "number" ||
    !Number.isInteger(body.baseVersion) ||
    body.baseVersion < 1 ||
    body.baseVersion > 2147483647 ||
    typeof body.segmentId !== "string" ||
    !body.segmentId
  )
    return reply({ code: "invalid_feedback" }, 400);
  const { baseVersion, segmentId } = body;
  const saving = body.action === "save";
  const rating = saving ? body.rating : null;
  const reason = saving ? (body.reason ?? null) : null;
  const note = saving ? (body.note ?? null) : null;
  if (
    saving &&
    (typeof rating !== "number" ||
      !Number.isInteger(rating) ||
      rating < 1 ||
      rating > 5 ||
      (reason !== null &&
        (typeof reason !== "string" || !Object.hasOwn(segmentKinds, reason))) ||
      (note !== null && (typeof note !== "string" || [...note].length > 140)))
  ) {
    return reply({ code: "invalid_feedback" }, 400);
  }
  const allowed = `SELECT p.version, json_extract(segment.value,'$.kind') AS kind
    FROM private_plans p, json_each(p.state,'$.selected.segments') AS segment
    WHERE p.id=?1 AND p.owner_id=?2 AND p.version=?3 AND json_extract(segment.value,'$.id')=?4`;
  const keys = [id, owner, baseVersion, segmentId];
  const write =
    body.action === "complete"
      ? db
          .prepare(
            `INSERT INTO visit_feedback(plan_id,owner_id,selected_version,segment_id)
        SELECT ?1,?2,?3,?4 WHERE EXISTS (${allowed})
        ON CONFLICT(plan_id,segment_id) DO NOTHING`,
          )
          .bind(...keys)
      : db
          .prepare(
            `UPDATE visit_feedback SET rating=?5,reason=?6,note=?7
        WHERE plan_id=?1 AND owner_id=?2 AND segment_id=?4 AND EXISTS (
          SELECT 1 FROM (${allowed}) WHERE
          ?6 IS NULL OR (?6='stroll' AND kind='stroll') OR
          (?6='long_walk' AND kind IN ('walk','ride')) OR (?6='wait' AND kind='meal'))`,
          )
          .bind(
            ...keys,
            rating,
            reason,
            typeof note === "string" ? note.trim() || null : null,
          );

  // Check the plan, apply the guarded write and read its result in one D1 transaction.
  const [plans, segments, , visits] = await db.batch<Record<string, unknown>>([
    db
      .prepare("SELECT version FROM private_plans WHERE id=? AND owner_id=?")
      .bind(id, owner),
    db.prepare(allowed).bind(...keys),
    write,
    db
      .prepare(
        "SELECT " +
          columns +
          " FROM visit_feedback WHERE plan_id=? AND owner_id=? AND segment_id=?",
      )
      .bind(id, owner, segmentId),
  ]);
  if (!plans.results.length) return reply({ code: "not_found" }, 404);
  if (plans.results[0].version !== baseVersion)
    return reply(
      { code: "version_conflict", currentVersion: plans.results[0].version },
      409,
    );
  if (!segments.results.length) return reply({ code: "unknown_segment" }, 400);
  if (
    typeof reason === "string" &&
    !segmentKinds[reason].includes(String(segments.results[0].kind))
  ) {
    return reply({ code: "invalid_feedback" }, 400);
  }
  if (!visits.results.length)
    return reply({ code: "completion_required" }, 409);
  return reply({ ok: true, visit: visits.results[0] });
}
