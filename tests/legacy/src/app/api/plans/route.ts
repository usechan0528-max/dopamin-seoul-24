import { privatePlanResponse } from "../../../services/private-plans";

export async function POST(request: Request) {
  return privatePlanResponse(request, "create");
}
