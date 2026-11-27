import {
  companionApi,
  nonempty,
  value,
  type RouteContext,
} from "../../handler";
export function GET(request: Request, context: RouteContext) {
  return companionApi(request, async ({ client, user }) => {
    const { id } = await context.params;
    const after = Number(new URL(request.url).searchParams.get("after") ?? 0);
    if (!Number.isSafeInteger(after) || after < 0)
      throw new TypeError("invalid cursor");
    const room = value(
      await client
        .from("rooms")
        .select("id,shared_segment,shared_version")
        .eq("id", id)
        .maybeSingle(),
    );
    if (!room) throw { code: "42501" };
    const messages = value(
      await client
        .from("room_messages")
        .select("id,room_id,sender_id,seq,original,language,translations")
        .eq("room_id", id)
        .gt("seq", after)
        .order("seq")
        .limit(100),
    );
    return { room, userId: user.id, messages };
  });
}
export function POST(request: Request, context: RouteContext) {
  return companionApi(request, async ({ client }) => {
    const { id } = await context.params;
    const body = await request.json();
    return value(
      await client.rpc("send_room_message", {
        p_room: id,
        p_request: body.requestId,
        p_original: nonempty(body.original, 2000),
        p_language: body.language,
        p_translations: {},
      }),
    );
  });
}
