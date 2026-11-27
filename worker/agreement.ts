import type {
  D1Database,
  D1PreparedStatement,
} from "@cloudflare/workers-types";
import {
  generateProposal,
  type AssistanceJob,
  type ProposalCard,
} from "../src/services/chat-assistance";
import type { Env } from "./env";
import { notifyRoom } from "./realtime";

interface StateRow {
  enabled: number;
  both: number;
  pending: number;
  version: number | null;
  card: string | null;
  rejected: number | null;
  accepted: number;
  votes: number;
  agreement_id: string | null;
  agreement_version: number | null;
  agreement_card: string | null;
}

function stateQuery(db: D1Database, room: string, user: string) {
  return db
    .prepare(
      `
    SELECT s.enabled, s.both, (s.both AND s.processed < s.last_seq) AS pending,
      p.version, p.card, p.rejected,
      EXISTS(SELECT 1 FROM proposal_votes v WHERE v.room_id = s.room_id
        AND v.version = p.version AND v.user_id = s.user_id) AS accepted,
      (SELECT count(*) FROM proposal_votes v WHERE v.room_id = s.room_id AND v.version = p.version) AS votes,
      a.id AS agreement_id, a.version AS agreement_version, confirmed.card AS agreement_card
    FROM chat_assistance_users s
    LEFT JOIN current_member_proposals p ON p.room_id = s.room_id AND p.user_id = s.user_id
    LEFT JOIN shared_agreements a ON a.room_id = s.room_id
    LEFT JOIN room_proposals confirmed ON confirmed.room_id = a.room_id AND confirmed.version = a.version
    WHERE s.room_id = ? AND s.user_id = ?
  `,
    )
    .bind(room, user);
}

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function stateResponse(row?: StateRow | null, conflict = false) {
  if (!row) return json({ error: "proposal_request_failed" }, 403);
  return json(
    {
      enabled: Boolean(row.enabled),
      both: Boolean(row.both),
      pending: Boolean(row.pending),
      proposal: row.card
        ? {
            version: row.version,
            card: JSON.parse(row.card),
            rejected: Boolean(row.rejected),
            accepted: Boolean(row.accepted),
            votes: row.votes,
          }
        : null,
      agreement: row.agreement_card
        ? {
            id: row.agreement_id,
            version: row.agreement_version,
            card: JSON.parse(row.agreement_card),
          }
        : null,
      ...(conflict && { conflict: true }),
    },
    conflict ? 409 : 200,
  );
}

async function toggleConsent(
  env: Env,
  room: string,
  user: string,
  enabled: boolean,
) {
  const db = env.DB;
  const initialize = db
    .prepare(
      `INSERT INTO chat_help(room_id)
    SELECT room_id FROM chat_assistance_users WHERE room_id = ? AND user_id = ?
    ON CONFLICT(room_id) DO NOTHING`,
    )
    .bind(room, user);
  // Only a real consent change fires the trigger which advances the epoch and skips prior chat.
  const toggle = enabled
    ? db
        .prepare(
          `INSERT INTO chat_help_members(room_id,user_id)
        SELECT room_id,user_id FROM chat_assistance_users WHERE room_id = ? AND user_id = ?
        ON CONFLICT(room_id,user_id) DO NOTHING`,
        )
        .bind(room, user)
    : db
        .prepare(
          `DELETE FROM chat_help_members WHERE room_id = ?1 AND user_id = ?2
        AND EXISTS(SELECT 1 FROM chat_assistance_users WHERE room_id = ?1 AND user_id = ?2)`,
        )
        .bind(room, user);
  const [, changed, state] = await db.batch<StateRow>([
    initialize,
    toggle,
    stateQuery(db, room, user),
  ]);
  if (changed.meta.changes) await notifyRoom(env, room);
  return stateResponse(state.results[0]);
}

interface JobRow {
  epoch: number;
  processed: number;
  through_seq: number;
  shared_version: number;
  shared_segment: string;
  prior_card: string | null;
  rejected: number | null;
  messages: string;
}

async function readJob(
  db: D1Database,
  room: string,
  user: string,
): Promise<AssistanceJob | null> {
  const row = await db
    .prepare(
      `
    SELECT s.epoch, s.processed, min(s.last_seq,s.processed+24) AS through_seq,
      s.shared_version, s.shared_segment, p.card AS prior_card, p.rejected,
      (SELECT json_group_array(json_object('id',m.id,'seq',m.seq,'language',m.language,
        'original',m.original,'sender',m.sender_id)) FROM
        (SELECT id,seq,language,original,sender_id FROM room_messages
         WHERE room_id = s.room_id AND seq > s.processed ORDER BY seq LIMIT 24) AS m) AS messages
    FROM chat_assistance_users s
    LEFT JOIN current_member_proposals p ON p.room_id = s.room_id AND p.user_id = s.user_id
    WHERE s.room_id = ? AND s.user_id = ? AND s.both AND s.processed < s.last_seq
  `,
    )
    .bind(room, user)
    .first<JobRow>();
  if (!row) return null;
  return {
    epoch: row.epoch,
    after: row.processed,
    through: row.through_seq,
    sharedVersion: row.shared_version,
    segment: JSON.parse(row.shared_segment),
    previous: row.prior_card ? JSON.parse(row.prior_card) : null,
    rejected: Boolean(row.rejected),
    messages: JSON.parse(row.messages),
  };
}

// The worker computes the card outside D1. Recheck the complete job snapshot under the D1 write transaction.
async function finishJob(
  env: Env,
  room: string,
  user: string,
  job: AssistanceJob,
  card: ProposalCard | null,
) {
  const current = `FROM chat_assistance_users WHERE room_id = ?1 AND user_id = ?2 AND both
    AND epoch = ?3 AND processed = ?4 AND shared_version = ?5
    AND ?6 > processed AND ?6 <= last_seq AND (?6 = last_seq OR ?6 - processed = 24)`;
  const args = [
    room,
    user,
    job.epoch,
    job.after,
    job.sharedVersion,
    job.through,
  ];
  const writes: D1PreparedStatement[] = [];
  if (card)
    writes.push(
      env.DB.prepare(
        `INSERT INTO room_proposals
    (room_id,version,epoch,shared_version,first_seq,last_seq,card)
    SELECT room_id,latest+1,epoch,shared_version,processed+1,?6,?7 ${current}`,
      ).bind(...args, JSON.stringify(card)),
    );
  writes.push(
    env.DB.prepare(
      `UPDATE chat_help SET processed = ?6, latest = latest + ?7
    WHERE room_id = ?1 AND EXISTS(SELECT 1 ${current})`,
    ).bind(...args, card ? 1 : 0),
  );
  const result = await env.DB.batch(writes);
  if (result[result.length - 1].meta.changes) await notifyRoom(env, room);
}

async function decision(
  env: Env,
  room: string,
  user: string,
  version: number,
  accept: boolean,
) {
  // Each statement in this batch observes the same consent, membership, proposal and message versions.
  const db = env.DB;
  const target = `FROM current_member_proposals p WHERE room_id = ?1 AND user_id = ?2
    AND version = ?3 AND processed = last_seq`;
  const eligible =
    target + " AND rejected = 0 AND json_extract(card,'$.question') IS NULL";
  const args = [room, user, version];
  const allowed = db
    .prepare(
      `SELECT 1 AS allowed ${
        accept
          ? eligible
          : target +
            ` AND NOT EXISTS(
      SELECT 1 FROM shared_agreements a WHERE a.room_id=p.room_id AND a.version=p.version)`
      }`,
    )
    .bind(...args);
  const statements = [allowed];
  if (accept) {
    statements.push(
      db
        .prepare(
          `INSERT INTO proposal_votes(room_id,version,user_id)
        SELECT room_id,version,user_id ${eligible} ON CONFLICT DO NOTHING`,
        )
        .bind(...args),
      db
        .prepare(
          `INSERT INTO shared_agreements(room_id,id,version)
        SELECT room_id,?4,version ${eligible} AND
          (SELECT count(*) FROM proposal_votes v WHERE v.room_id=p.room_id AND v.version=p.version) = 2
        ON CONFLICT(room_id) DO UPDATE SET version=excluded.version
          WHERE excluded.version > shared_agreements.version`,
        )
        .bind(...args, crypto.randomUUID()),
    );
  } else {
    statements.push(
      db
        .prepare(
          `UPDATE room_proposals SET rejected = 1
      WHERE room_id = ?1 AND version = ?3 AND rejected = 0 AND EXISTS (
        SELECT 1 ${target} AND NOT EXISTS (
          SELECT 1 FROM shared_agreements a WHERE a.room_id=p.room_id AND a.version=p.version))`,
        )
        .bind(...args),
    );
  }
  const results = await db.batch<StateRow>([
    ...statements,
    stateQuery(db, room, user),
  ]);
  if (results.slice(1, -1).some((result) => result.meta.changes > 0))
    await notifyRoom(env, room);
  return stateResponse(
    results[results.length - 1].results[0],
    !results[0].results.length,
  );
}

export async function agreementRoutes(
  request: Request,
  env: Env,
  user: string,
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const match =
    /^\/api\/rooms\/([^/]+)\/(assistance|proposals)(?:\/([^/]+)\/(acceptances|rejections))?$/.exec(
      path,
    );
  if (!match || (match[2] === "assistance" && match[3])) return null;
  const [, room, resource, version, action] = match;
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(room))
    return json({ error: "invalid_room" }, 400);
  if (resource === "assistance") {
    if (request.method === "GET")
      return stateResponse(
        await stateQuery(env.DB, room, user).first<StateRow>(),
      );
    if (request.method !== "PUT")
      return json({ error: "method_not_allowed" }, 405);
    const body = (await request.json().catch(() => null)) as {
      enabled?: unknown;
    } | null;
    if (typeof body?.enabled !== "boolean")
      return json({ error: "invalid_consent" }, 400);
    return toggleConsent(env, room, user, body.enabled);
  }
  if (request.method !== "POST")
    return json({ error: "method_not_allowed" }, 405);
  if (version) {
    if (!/^[1-9]\d{0,8}$/.test(version))
      return json({ error: "invalid_version" }, 400);
    return decision(env, room, user, Number(version), action === "acceptances");
  }
  const job = await readJob(env.DB, room, user);
  if (job?.messages.length)
    await finishJob(env, room, user, job, await generateProposal(job));
  return stateResponse(await stateQuery(env.DB, room, user).first<StateRow>());
}
