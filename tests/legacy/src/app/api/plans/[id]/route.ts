import { privatePlanResponse } from "../../../../services/private-plans";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return privatePlanResponse(request, "restore", (await context.params).id);
}
