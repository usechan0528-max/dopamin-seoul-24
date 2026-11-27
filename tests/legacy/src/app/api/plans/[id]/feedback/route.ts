import { feedbackResponse } from "../../../../../services/visit-feedback";

type Context = { params: Promise<{ id: string }> };

export function GET(request: Request, context: Context) {
  return feedbackResponse(request, context, false);
}

export function POST(request: Request, context: Context) {
  return feedbackResponse(request, context, true);
}
