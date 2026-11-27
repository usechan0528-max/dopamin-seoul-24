import { companionApi, nonempty, value } from "../rooms/handler";
export function GET(request: Request) {
  return companionApi(request, async ({ client }) =>
    value(await client.rpc("browse_listings")),
  );
}
export function POST(request: Request) {
  return companionApi(request, async ({ client }) => {
    const body = await request.json();
    return {
      id: value(
        await client.rpc("publish_listing", {
          p_plan: body.planId,
          p_segment: nonempty(body.segmentId, 180),
          p_request: body.requestId,
          p_language: body.language,
          p_deadline: body.deadline,
        }),
      ),
    };
  });
}
