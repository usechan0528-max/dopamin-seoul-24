import type { DurableObjectState } from "@cloudflare/workers-types";
import type { Env } from "./env";
import { isRoomMember } from "./rooms";

declare const WebSocketPair: typeof import("@cloudflare/workers-types").WebSocketPair;

export class RoomEvents {
  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/notify" && request.method === "POST") {
      for (const socket of this.state.getWebSockets()) {
        const { room, user } = socket.deserializeAttachment() as {
          room: string;
          user: string;
        };
        try {
          if (await isRoomMember(this.env.DB, room, user))
            socket.send("changed");
          else socket.close(1008, "Room closed");
        } catch {
          socket.close(1011, "Reconnect");
        }
      }
      return new Response(null, { status: 204 });
    }
    if (
      path !== "/connect" ||
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
    )
      return new Response(null, { status: 404 });
    const pair = new WebSocketPair();
    this.state.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({
      room: request.headers.get("x-room"),
      user: request.headers.get("x-user"),
    });
    const upgrade = {
      status: 101,
      webSocket: pair[0],
      headers: { "Sec-WebSocket-Protocol": "nightmate" },
    };
    return new Response(null, upgrade);
  }

  webSocketMessage(socket: WebSocket) {
    socket.close(1008, "Notifications only");
  }
  webSocketClose(socket: WebSocket, code: number) {
    if ([1004, 1005, 1006, 1015].includes(code)) socket.close();
    else socket.close(code);
  }
}

export async function notifyRoom(env: Env, room: string) {
  // Delivery is best effort. Every client also reads the durable message cursor.
  try {
    await env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(
      "https://room/notify",
      { method: "POST" },
    );
  } catch {
    console.warn("Realtime notification unavailable");
  }
}

export async function issueTicket(
  request: Request,
  env: Env,
  room: string,
  user: string,
) {
  if (!(await isRoomMember(env.DB, room, user)))
    return Response.json({ code: "forbidden" }, { status: 403 });
  const ticket = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM room_tickets WHERE expires_at<=unixepoch()"),
    env.DB.prepare(
      "INSERT INTO room_tickets VALUES (?,?,?,unixepoch()+30)",
    ).bind(ticket, room, user),
  ]);
  const url = new URL(
    "/api/rooms/" + room + "/socket",
    env.PUBLIC_REALTIME_ORIGIN || request.url,
  );
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return Response.json({ url: url.toString(), ticket });
}

export async function connectRoom(request: Request, env: Env, room: string) {
  const [protocol, ticket] = (
    request.headers.get("Sec-WebSocket-Protocol") ?? ""
  )
    .split(",")
    .map((s) => s.trim());
  if (
    protocol !== "nightmate" ||
    !ticket ||
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket"
  )
    return new Response(null, { status: 403 });
  const user = await env.DB.prepare(
    "DELETE FROM room_tickets WHERE ticket=? AND room_id=? AND expires_at>unixepoch() RETURNING user_id",
  )
    .bind(ticket, room)
    .first<string>("user_id");
  if (!user || !(await isRoomMember(env.DB, room, user)))
    return new Response(null, { status: 403 });
  return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(
    "https://room/connect",
    {
      headers: {
        Upgrade: "websocket",
        "x-room": room,
        "x-user": user,
        "Sec-WebSocket-Protocol": "nightmate",
      },
    },
  );
}
