import { planVisits, readFeedbackSignals } from "./visit-feedback";
import { plan, revise } from "@/lib/itinerary-engine";
import { isLanguageLocale } from "@/types/language";
import { interpret, toPlanRequest } from "@/services/language-input";
import {
  DEMO_SNAPSHOT_ID,
  PUBLISHED_SNAPSHOT_ID,
  loadSnapshot,
  validDate,
} from "@/services/seoul-data";
import {
  getRequestSupabase,
  getServerSupabase,
  SupabaseRequestError,
} from "./supabase";

import type { PlanState, PrivatePlan } from "@/types/private-plan";
export type { PrivatePlan } from "@/types/private-plan";
type Action = "create" | "restore" | "revision" | "selection";
type Auth = Awaited<ReturnType<typeof getRequestSupabase>>;
type Body = Record<string, unknown>;

function fail(status: number, code: string): never {
  throw new SupabaseRequestError(status, code);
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
  return body;
}
async function restore(
  { client, user }: Auth,
  id: string,
): Promise<PrivatePlan> {
  const { data, error } = await client
    .from("private_plans")
    .select("id, version, state")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (error) fail(503, "storage_unavailable");
  if (!data) fail(404, "not_found");
  return { ...data.state, id: data.id, version: data.version };
}
async function priorWrite(
  { client, user }: Auth,
  requestId: string,
  id: string | null,
  base: number,
) {
  const { data, error } = await client
    .from("private_plan_versions")
    .select("plan_id, base_version, version, state")
    .eq("owner_id", user.id)
    .eq("request_id", requestId)
    .maybeSingle();
  if (error) fail(503, "storage_unavailable");
  if (!data) return null;
  if (data.base_version !== base || (id && data.plan_id !== id))
    fail(409, "request_id_reused");
  return { ...data.state, id: data.plan_id, version: data.version };
}
function response(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

async function handle(request: Request, action: Action, planId?: string) {
  const auth = await getRequestSupabase(request);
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
    if (snapshotId !== DEMO_SNAPSHOT_ID && snapshotId !== PUBLISHED_SNAPSHOT_ID)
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
            : await readFeedbackSignals(auth),
        ),
        selected: null,
      };
    } else if (existing?.selected && interpreted.kind === "change") {
      const visits = await planVisits(auth, existing.id);
      if (visits.error) fail(503, "storage_unavailable");
      const completedSegmentIds = [
        ...new Set<string>([
          ...existing.selected.completedSegmentIds,
          ...(visits.data ?? []).map((row) => row.segment_id),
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
  const { data, error } = await getServerSupabase().rpc("write_private_plan", {
    p_owner: auth.user.id,
    p_plan: id,
    p_request: requestId,
    p_base: base,
    p_state: state,
  });
  if (error?.code === "40001") fail(409, "version_conflict");
  if (error || !data) fail(503, "storage_unavailable");
  return response(
    data,
    data.code === "not_found" ? 404 : data.code ? 409 : 200,
  );
}

export async function privatePlanResponse(
  request: Request,
  action: Action,
  id?: string,
) {
  try {
    return await handle(request, action, id);
  } catch (error) {
    if (error instanceof SupabaseRequestError)
      return response({ code: error.code }, error.status);
    return response({ code: "service_unavailable" }, 503);
  }
}
