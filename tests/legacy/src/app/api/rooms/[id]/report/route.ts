import {
  companionApi,
  nonempty,
  value,
  type RouteContext,
} from "../../handler";
export function POST(request: Request, context: RouteContext) {
  return companionApi(request, async ({ client }) => ({
    ok: value(
      await client.rpc("room_action", {
        p_room: (await context.params).id,
        p_kind: "report",
        p_reason: nonempty((await request.json()).reason, 1000),
      }),
    ),
  }));
}
