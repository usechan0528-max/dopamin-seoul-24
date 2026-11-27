import {
  companionApi,
  value,
  type RouteContext,
} from "../../../rooms/handler";
export function POST(request: Request, context: RouteContext) {
  return companionApi(request, async ({ client }) => ({
    id: value(
      await client.rpc("apply_listing", { p_id: (await context.params).id }),
    ),
  }));
}
