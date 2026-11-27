import type { Env } from "./env";
import { openAnonymousSession, sessionUser } from "./session";
import { planRoutes } from "./plans";
import { feedbackRoutes } from "./feedback";
import { roomRoutes } from "./rooms";
import { agreementRoutes } from "./agreement";
import { connectRoom, issueTicket } from "./realtime";
import { transcribeRequest } from "./transcribe";
import { loadJamsilLastTrain } from "../src/services/jamsil-last-train";
import { validDate } from "../src/services/seoul-data";
export { RoomEvents } from "./realtime";

async function dispatch(request: Request, env: Env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/api/transit/ttukseom-jamsil" && request.method === "GET") {
    const date = url.searchParams.get("serviceDate");
    if (!date || !validDate(date))
      return Response.json({ code: "invalid_service_date" }, { status: 400 });
    return Response.json(loadJamsilLastTrain(date));
  }
  if (path === "/api/health" && request.method === "GET")
    return Response.json({ ok: true });
  const socket = /^\/api\/rooms\/([a-f0-9-]{36})\/socket$/.exec(path);
  if (socket && request.method === "GET")
    return connectRoom(request, env, socket[1]);
  if (
    request.headers.get("sec-fetch-site") === "cross-site" &&
    request.method !== "GET"
  )
    return Response.json({ code: "forbidden" }, { status: 403 });
  if (path === "/api/session" && request.method === "POST")
    return openAnonymousSession(request, env.DB, env.SESSION_LIMIT);
  const user = await sessionUser(request, env.DB);
  if (!user)
    return Response.json({ code: "authentication_required" }, { status: 401 });
  if (path === "/api/transcribe" && request.method === "POST")
    return transcribeRequest(request, user, env.SPEECH_LIMIT, env.AI);
  if (socket && request.method === "POST")
    return issueTicket(request, env, socket[1], user);  return (
    (await planRoutes(request, env, user)) ??
    (await feedbackRoutes(request, env, user)) ??
    (await roomRoutes(request, env, user)) ??
    (await agreementRoutes(request, env, user)) ??
    Response.json({ code: "not_found" }, { status: 404 })
  );
}

const cacheControl = "private, no-store";

const worker = {
  async fetch(request: Request, env: Env) {
    try {
      const response = await dispatch(request, env);
      if (response.status !== 101)
        response.headers.set("Cache-Control", cacheControl);
      return response;
    } catch {
      return Response.json(
        { code: "service_unavailable" },
        { status: 503, headers: { "Cache-Control": cacheControl } },
      );
    }
  },
};

export default worker;
