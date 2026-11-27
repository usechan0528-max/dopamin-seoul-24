import { translate } from "../src/services/language-input";
import { isLanguageLocale } from "../src/types/language";
import type { Env } from "./env";
import { notifyRoom } from "./realtime";

type Db = Env["DB"];
type Row = Record<string, unknown>;
type Body = Record<string, unknown>;
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const membership =
  "SELECT 1 FROM active_room_members WHERE room_id=? AND user_id=?";

class RoomError extends Error {
  constructor(readonly status: number) {
    super("Invalid room operation");
  }
}
function fail(status: number): never {
  throw new RoomError(status);
}
function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
function string(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    fail(400);
  return value.trim();
}
function uuid(value: unknown) {
  const id = string(value, 36);
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) fail(400);
  return id.toLowerCase();
}
function locale(value: unknown) {
  if (!isLanguageLocale(value)) fail(400);
  return value;
}
async function read(req: Request): Promise<Body> {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) fail(400);
  return body as Body;
}

export async function isRoomMember(db: Db, room: string, user: string) {
  return Boolean(await db.prepare(membership).bind(room, user).first());
}

async function browse(db: Db, user: string) {
  const { results } = await db
    .prepare(
      `
    SELECT l.id, l.shared_segment AS segment, l.language, l.deadline, l.owner_id=?1 AS mine,
      CASE WHEN matched THEN 'matched' WHEN deadline<=${now} THEN 'expired' ELSE 'open' END AS status,
      EXISTS(SELECT 1 FROM companion_applications a WHERE a.listing_id=l.id AND a.applicant_id=?1) AS applied,
      CASE WHEN owner_id=?1 THEN (SELECT json_group_array(id) FROM (
        SELECT a.id FROM companion_applications a WHERE a.listing_id=l.id ORDER BY a.id
      )) ELSE '[]' END AS applications,
      (SELECT r.id FROM rooms r JOIN active_room_members m ON m.room_id=r.id
        WHERE r.listing_id=l.id AND m.user_id=?1) AS roomId
    FROM companion_listings l
    WHERE NOT EXISTS(SELECT 1 FROM blocked_pairs WHERE actor=?1 AND peer=l.owner_id)
      AND (owner_id=?1 OR (matched=0 AND deadline>${now}) OR
        EXISTS(SELECT 1 FROM companion_applications a WHERE a.listing_id=l.id AND a.applicant_id=?1))
    ORDER BY l.deadline,l.id`,
    )
    .bind(user)
    .all();
  return results.map((row) => {
    const { id, kind, placeId, startAt, endAt, costWon } = JSON.parse(String(row.segment));
    return {
      ...row,
      segment: { id, kind, placeId, startAt, endAt, costWon },
      applications: JSON.parse(String(row.applications)),
      mine: Boolean(row.mine),
      applied: Boolean(row.applied),
    };
  });
}

async function publish(db: Db, user: string, body: Body) {
  const plan = uuid(body.planId),
    segment = string(body.segmentId, 180),
    req = uuid(body.requestId);
  const lang = locale(body.language),
    parsed = Date.parse(string(body.deadline, 80));
  if (!Number.isFinite(parsed)) fail(400);
  const deadline = new Date(parsed).toISOString();
  const live = `owner_id=?1 AND (request_id=?2 OR (source_plan_id=?3 AND json_extract(shared_segment,'$.id')=?4
    AND matched=0 AND deadline>${now}))`;
  const same = [user, req, plan, segment];
  const [, current] = await db.batch<Row>([
    db
      .prepare(
        `INSERT INTO companion_listings(id,owner_id,request_id,source_plan_id,shared_segment,language,deadline)
      SELECT ?5,?1,?2,?3,json_patch(json_object('id',?4,'kind','meal','placeId',s.value->>'$.to',
        'startAt',s.value->>'$.startAt','endAt',s.value->>'$.endAt','costWon',s.value->>'$.costWon'),
        json_object('snapshotId',p.state->>'$.snapshotId')),?6,?7
      FROM private_plans p,json_each(coalesce(json_extract(p.state,'$.selected.segments'), json_array(json_extract(p.state,'$.meal')))) s
      WHERE p.id=?3 AND p.owner_id=?1 AND s.value->>'$.kind'='meal' AND s.value->>'$.id'=?4 AND ?7>${now}
        AND NOT EXISTS(SELECT 1 FROM companion_listings WHERE ${live}) LIMIT 1`,
      )
      .bind(...same, crypto.randomUUID(), lang, deadline),
    db
      .prepare(
        `SELECT id FROM companion_listings WHERE ${live} ORDER BY (request_id=?2) DESC LIMIT 1`,
      )
      .bind(...same),
  ]);
  if (!current.results.length) fail(parsed <= Date.now() ? 409 : 403);
  return { id: current.results[0].id };
}

async function apply(db: Db, user: string, listing: string) {
  const [, result] = await db.batch<Row>([
    db
      .prepare(
        `INSERT INTO companion_applications(id,listing_id,applicant_id)
      SELECT ?3,id,?2 FROM companion_listings l WHERE l.id=?1 AND owner_id<>?2
        AND matched=0 AND deadline>${now} AND NOT EXISTS (SELECT 1 FROM blocked_pairs WHERE actor=?2 AND peer=l.owner_id)
      ON CONFLICT(listing_id,applicant_id) DO NOTHING`,
      )
      .bind(listing, user, crypto.randomUUID()),
    db
      .prepare(
        `SELECT a.id, (l.owner_id=?2 OR EXISTS(SELECT 1 FROM blocked_pairs WHERE actor=?2 AND peer=l.owner_id)) AS denied
      FROM companion_listings l LEFT JOIN companion_applications a ON a.listing_id=l.id AND a.applicant_id=?2
      WHERE l.id=?1`,
      )
      .bind(listing, user),
  ]);
  const row = result.results[0];
  if (!row) fail(404);
  if (row.denied) fail(403);
  if (!row.id) fail(409);
  return { id: row.id };
}

async function approve(db: Db, user: string, application: string) {
  const [, result] = await db.batch<Row>([
    db
      .prepare(
        `INSERT INTO rooms(id,listing_id,application_id,shared_segment)
      SELECT ?3,l.id,a.id,l.shared_segment FROM companion_applications a JOIN companion_listings l ON l.id=a.listing_id
      WHERE a.id=?1 AND l.owner_id=?2 AND l.matched=0 AND l.deadline>${now}
        AND NOT EXISTS(SELECT 1 FROM blocked_pairs WHERE actor=?2 AND peer=a.applicant_id)
      ON CONFLICT(listing_id) DO NOTHING`,
      )
      .bind(application, user, crypto.randomUUID()),
    db
      .prepare(
        `SELECT r.id, (l.owner_id<>?2 OR EXISTS(SELECT 1 FROM blocked_pairs WHERE actor=?2 AND peer=a.applicant_id)) AS denied
      FROM companion_applications a JOIN companion_listings l ON l.id=a.listing_id
      LEFT JOIN rooms r ON r.application_id=a.id WHERE a.id=?1`,
      )
      .bind(application, user),
  ]);
  const row = result.results[0];
  if (!row) fail(404);
  if (row.denied) fail(403);
  if (!row.id) fail(409);
  return { roomId: row.id };
}

function messageRow(row: Row) {
  return { ...row, translations: JSON.parse(String(row.translations)) };
}
async function messages(db: Db, user: string, room: string, after: number) {
  if (!Number.isSafeInteger(after) || after < 0) fail(400);
  const [metadata, page] = await db.batch<Row>([
    db
      .prepare(
        `SELECT id,shared_version,shared_segment FROM rooms WHERE id=? AND EXISTS(${membership})`,
      )
      .bind(room, room, user),
    db
      .prepare(
        `SELECT id,room_id,sender_id,seq,original,language,translations FROM room_messages
      WHERE room_id=? AND seq>? AND EXISTS(${membership}) ORDER BY seq LIMIT 100`,
      )
      .bind(room, after, room, user),
  ]);
  const row = metadata.results[0];
  if (!row) fail(403);
  return {
    room: { ...row, shared_segment: JSON.parse(String(row.shared_segment)) },
    userId: user,
    messages: page.results.map(messageRow),
  };
}

async function send(env: Env, user: string, room: string, body: Body) {
  const original = string(body.original, 2000),
    lang = locale(body.language),
    requestId = uuid(body.requestId);
  const [insert, result] = await env.DB.batch<Row>([
    env.DB.prepare(
      `INSERT INTO room_messages(id,room_id,seq,sender_id,request_id,original,language)
      SELECT ?1,r.id,r.last_seq+1,?2,?3,?4,?5 FROM rooms r WHERE r.id=?6
        AND EXISTS(SELECT 1 FROM active_room_members WHERE room_id=r.id AND user_id=?2)
      ON CONFLICT(room_id,sender_id,request_id) DO NOTHING RETURNING id`,
    ).bind(crypto.randomUUID(), user, requestId, original, lang, room),
    env.DB.prepare(
      `SELECT * FROM room_messages WHERE room_id=? AND sender_id=? AND request_id=?
      AND EXISTS(${membership})`,
    ).bind(room, user, requestId, room, user),
  ]);
  if (!result.results[0]) fail(403);
  if (insert.results.length) await notifyRoom(env, room);
  return messageRow(result.results[0]);
}

async function translation(
  env: Env,
  user: string,
  room: string,
  message: string,
  body: Body,
) {
  const lang = locale(body.locale);
  const row = await env.DB.prepare(
    `SELECT original,language,translations FROM room_messages
    WHERE room_id=? AND id=? AND EXISTS(${membership})`,
  )
    .bind(room, message, room, user)
    .first<{ original: string; language: string; translations: string }>();
  if (!row) fail(403);
  if (row.language === lang) return { text: row.original };
  const cached = JSON.parse(row.translations)[lang];
  if (cached) return { text: cached };
  const result = await translate(row.original, lang);
  if (result.kind === "error") return { text: null };
  const saved = await env.DB.prepare(
    `UPDATE room_messages SET translations=json_set(translations,?,?)
    WHERE room_id=? AND id=? AND EXISTS(${membership}) RETURNING id`,
  )
    .bind("$." + lang, result.text, room, message, room, user)
    .first();
  if (!saved) fail(403);
  return { text: result.text };
}

async function act(
  env: Env,
  user: string,
  room: string,
  kind: string,
  reason: string,
) {
  // Historical membership permits a report after leaving. Actions cannot expose message data.
  const action = await env.DB.prepare(
    `INSERT INTO room_actions(room_id,actor_id,target_id,kind,reason)
    SELECT m.room_id,m.user_id,peer.user_id,?3,?4 FROM room_members m JOIN room_members peer
      ON peer.room_id=m.room_id AND peer.user_id<>m.user_id WHERE m.room_id=?1 AND m.user_id=?2
    ON CONFLICT(room_id,actor_id,kind) DO UPDATE SET
      reason=excluded.reason, created_at=CASE WHEN room_actions.reason<>excluded.reason
        THEN excluded.created_at ELSE room_actions.created_at END
    RETURNING room_id`,
  )
    .bind(room, user, kind, reason)
    .first();
  if (!action) fail(403);
  if (kind !== "report") await notifyRoom(env, room);
  return { ok: true };
}

export async function roomRoutes(
  req: Request,
  env: Env,
  user: string,
): Promise<Response | null> {
  const url = new URL(req.url),
    path = url.pathname,
    post = req.method === "POST";
  try {
    if (path === "/api/listings") {
      if (req.method === "GET") return json(await browse(env.DB, user));
      if (post) return json(await publish(env.DB, user, await read(req)));
      return json({ error: "method_not_allowed" }, 405);
    }
    const application = /^\/api\/listings\/([^/]+)\/applications$/.exec(path);
    if (post && application)
      return json(await apply(env.DB, user, uuid(application[1])));
    const approval = /^\/api\/applications\/([^/]+)\/approval$/.exec(path);
    if (post && approval)
      return json(await approve(env.DB, user, uuid(approval[1])));
    const resource =
      /^\/api\/rooms\/([^/]+)\/(messages|leave|block|report)$/.exec(path);
    if (resource) {
      const room = uuid(resource[1]),
        action = resource[2];
      if (action === "messages") {
        if (post) return json(await send(env, user, room, await read(req)));
        if (req.method === "GET")
          return json(
            await messages(
              env.DB,
              user,
              room,
              Number(url.searchParams.get("after") ?? 0),
            ),
          );
      } else if (post)
        return json(
          await act(
            env,
            user,
            room,
            action,
            action === "report" ? string((await read(req)).reason, 1000) : "",
          ),
        );
      return json({ error: "method_not_allowed" }, 405);
    }
    const trans =
      /^\/api\/rooms\/([^/]+)\/messages\/([^/]+)\/translation$/.exec(path);
    if (post && trans)
      return json(
        await translation(
          env,
          user,
          uuid(trans[1]),
          uuid(trans[2]),
          await read(req),
        ),
      );
    return null;
  } catch (error) {
    if (!(error instanceof RoomError)) throw error;
    return json(
      {
        error:
          error.status === 409
            ? "closed"
            : error.status === 403
              ? "access_denied"
              : "request_failed",
      },
      error.status,
    );
  }
}
