import {
  getRequestSupabase,
  getServerSupabase,
  SupabaseRequestError,
} from "./supabase";
import { generateProposal, processAssistance } from "@/services/chat-assistance";

export function decisionStatus(state: {
  conflict?: boolean;
  [key: string]: unknown;
}) {
  return state.conflict ? 409 : 200;
}
type Operation = "read" | "toggle" | "process" | "accept" | "reject";
export async function handleProposal(
  request: Request,
  id: string,
  op: Operation,
  version?: string,
) {
  try {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
      return Response.json({ error: "invalid_room" }, { status: 400 });
    const { client } = await getRequestSupabase(request);
    async function rpc(
      name: string,
      args: Record<string, unknown>,
      server = false,
    ) {
      const { data, error } = await (server ? getServerSupabase() : client).rpc(
        name,
        { p_room: id, ...args },
      );
      if (error)
        throw new SupabaseRequestError(
          error.code === "42501" ? 403 : 503,
          "proposal_request_failed",
        );
      return data;
    }
    if (op === "accept" || op === "reject") {
      if (!version || !/^[1-9]\d{0,8}$/.test(version))
        return Response.json({ error: "invalid_version" }, { status: 400 });
      const state = await rpc("decide_proposal", {
        p_version: Number(version),
        p_accept: op === "accept",
      });
      return Response.json(state, { status: decisionStatus(state) });
    }
    if (op === "toggle") {
      const body = await request.json().catch(() => null);
      if (typeof body?.enabled !== "boolean")
        return Response.json({ error: "invalid_consent" }, { status: 400 });
      await rpc("set_chat_help", { p_enabled: body.enabled });
    }
    if (op === "process") {
      await processAssistance(
        await rpc("assistance_job", {}),
        generateProposal,
        async (job, card) => {
          await rpc(
            "finish_chat_help",
            {
              p_epoch: job.epoch,
              p_after: job.after,
              p_through: job.through,
              p_shared: job.sharedVersion,
              p_card: card,
            },
            true,
          );
        },
      );
    }
    return Response.json(await rpc("proposal_state", {}), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    return Response.json(
      {
        error:
          e instanceof SupabaseRequestError ? e.code : "assistance_unavailable",
      },
      { status: e instanceof SupabaseRequestError ? e.status : 503 },
    );
  }
}
