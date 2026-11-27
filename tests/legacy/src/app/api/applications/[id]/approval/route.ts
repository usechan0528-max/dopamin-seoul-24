import {
  companionApi,
  value,
  type RouteContext,
} from "../../../rooms/handler";
export function POST(request: Request, context: RouteContext) {
  return companionApi(request, async ({ client }) => ({
    roomId: value(
      await client.rpc("approve_application", {
        p_id: (await context.params).id,
      }),
    ),
  }));
}
