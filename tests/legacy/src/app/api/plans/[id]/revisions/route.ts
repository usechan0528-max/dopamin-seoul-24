import { privatePlanResponse } from "../../../../../services/private-plans";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return privatePlanResponse(request, "revision", (await context.params).id);
}
