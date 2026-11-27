import { getRequestSupabase, SupabaseRequestError } from "./supabase";

type Session = Awaited<ReturnType<typeof getRequestSupabase>>;
type Context = { params: Promise<{ id: string }> };

function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

// Each rule needs only one matching visit, irrespective of the history size.
export async function readFeedbackSignals({ client, user }: Session) {
  try {
    const visits = () =>
      client
        .from("visit_feedback")
        .select("rating")
        .eq("owner_id", user.id)
        .limit(1);
    const [stroll, walking] = await Promise.all([
      visits().eq("reason", "stroll").gte("rating", 4),
      visits().eq("reason", "long_walk").lte("rating", 2),
    ]);
    if (stroll.error || walking.error) return undefined;
    return {
      stroll: Boolean(stroll.data?.length),
      shortWalk: Boolean(walking.data?.length),
    };
  } catch {
    return undefined;
  }
}

export function planVisits({ client, user }: Session, id: string) {
  return client
    .from("visit_feedback")
    .select("segment_id,rating,reason,note")
    .eq("owner_id", user.id)
    .eq("plan_id", id);
}

export async function feedbackResponse(
  request: Request,
  context: Context,
  write: boolean,
) {
  try {
    const auth = await getRequestSupabase(request);
    const { id } = await context.params;
    if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))
      return reply({ code: "invalid_id" }, 400);
    if (!write) {
      const result = await planVisits(auth, id);
      return result.error
        ? reply({ code: "storage_unavailable" }, 503)
        : reply({ visits: result.data });
    }
    const body = await request.json().catch(() => null);
    if (
      !body ||
      !["save", "delete", "complete"].includes(body.action) ||
      !Number.isInteger(body.baseVersion) ||
      body.baseVersion < 1 ||
      body.baseVersion > 2147483647 ||
      typeof body.segmentId !== "string" ||
      !body.segmentId ||
      (body.action === "save" &&
        (!Number.isInteger(body.rating) ||
          body.rating < 1 ||
          body.rating > 5 ||
          (body.reason != null &&
            !["stroll", "long_walk", "wait"].includes(body.reason)) ||
          (body.note != null &&
            (typeof body.note !== "string" ||
              Array.from(body.note).length > 140))))
    ) {
      return reply({ code: "invalid_feedback" }, 400);
    }
    const saving = body.action === "save";
    const { data, error } = await auth.client.rpc("write_visit_feedback", {
      p_plan: id,
      p_version: body.baseVersion,
      p_segment: body.segmentId,
      p_action: body.action,
      p_rating: saving ? body.rating : null,
      p_reason: saving ? (body.reason ?? null) : null,
      p_note: saving ? (body.note ?? null) : null,
    });
    if (error || !data) return reply({ code: "storage_unavailable" }, 503);
    if (data.code) {
      const statuses: Record<string, number> = {
        not_found: 404,
        version_conflict: 409,
        completion_required: 409,
        unknown_segment: 400,
        invalid_feedback: 400,
      };
      return reply({ code: data.code }, statuses[data.code] ?? 503);
    }
    return reply({ ok: true, visit: data });
  } catch (error) {
    if (error instanceof SupabaseRequestError)
      return reply({ code: error.code }, error.status);
    return reply({ code: "storage_unavailable" }, 503);
  }
}
