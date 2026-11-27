import { randomBytes, randomUUID } from "node:crypto";
import { request as requestUpgrade } from "node:http";
import { readdir, readFile } from "node:fs/promises";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import { afterAll, beforeAll, expect, it } from "vitest";

let worker: Miniflare;
let base: URL;
beforeAll(async () => {
  const bundle = await build({
    entryPoints: ["worker/index.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    external: ["node:*"],
    tsconfig: "worker/tsconfig.json",
  });
  worker = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-07-30",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"],
    durableObjects: { ROOMS: { className: "RoomEvents", useSQLite: true } },  });
  base = await worker.ready;
  const db = await worker.getD1Database("DB");
  for (const file of (await readdir("worker/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const source = await readFile("worker/migrations/" + file, "utf8");
    for (const statement of unstable_splitSqlQuery(source))
      await db.prepare(statement).run();
  }
}, 60000);
afterAll(async () => {
  await worker?.dispose();
});

async function session() {
  const response = await fetch(new URL("/api/session", base), {
    method: "POST",
  });
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  expect(cookie).toMatch(/^nm_session=/);
  return { id: (await response.json()).id as string, cookie: cookie! };
}

function event<K extends keyof WebSocketEventMap>(
  socket: WebSocket,
  kind: K,
): Promise<WebSocketEventMap[K]> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      socket.removeEventListener(kind, done);
      socket.removeEventListener("error", failed);
    };
    const done = (e: WebSocketEventMap[K]) => {
      stop();
      resolve(e);
    };
    const failed = () => {
      stop();
      reject(Error("WebSocket error waiting for " + kind));
    };
    const timer = setTimeout(() => {
      stop();
      reject(
        Error(
          "Timed out waiting for " + kind + ", readyState " + socket.readyState,
        ),
      );
    }, 8000);
    socket.addEventListener(kind, done);
    socket.addEventListener("error", failed);
  });
}

// Observe the server close frame itself. The local Node WebSocket client can stay CLOSING
// while its HTTP upgrade proxy waits for TCP teardown.
async function watchCloseFrame(url: string, ticket: string) {
  const endpoint = new URL(url);
  endpoint.protocol = "http:";
  const req = requestUpgrade(endpoint, {
    headers: {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
      "Sec-WebSocket-Protocol": "nightmate, " + ticket,
    },
  });
  const opened = new Promise<import("node:stream").Duplex>(
    (resolve, reject) => {
      req.once("error", reject);
      req.once("response", (response) => {
        response.resume();
        reject(Error("Upgrade " + response.statusCode));
      });
      req.once("upgrade", (_, socket, head) => {
        if (head.length) socket.unshift(head);
        resolve(socket);
      });
    },
  );
  req.end();
  const peer = await opened;
  const frame = (async () => {
    let received = Buffer.alloc(0);
    for await (const chunk of peer) {
      received = Buffer.concat([received, chunk]);
      if (received.length >= 4) {
        expect(received[0]).toBe(0x88); // FIN + close opcode
        expect(received[1] & 0x80).toBe(0); // server frames are unmasked
        return received.readUInt16BE(2);
      }
    }
    throw Error("Socket ended before close frame");
  })();
  return { frame, dispose: () => peer.destroy() };
}
it("opens a one-use room socket, notifies a peer and revokes access on block", async () => {
  const [a, b, outsider] = await Promise.all([session(), session(), session()]);
  const [room, listing, application] = Array.from({ length: 3 }, () =>
    randomUUID(),
  );
  const db = await worker.getD1Database("DB");
  const segment = JSON.stringify({
    id: "meal",
    kind: "meal",
    placeId: "meal",
    startAt: "2026-11-27T20:30:00+09:00",
    endAt: "2026-11-27T21:00:00+09:00",
    costWon: 12000,
  });
  await db.batch([
    db
      .prepare(
        "INSERT INTO companion_listings(id,owner_id,request_id,source_plan_id,shared_segment,language,deadline) VALUES(?,?,?,?,?,'en',?)",
      )
      .bind(
        listing,
        a.id,
        randomUUID(),
        randomUUID(),
        segment,
        new Date(Date.now() + 60000).toISOString(),
      ),
    db
      .prepare(
        "INSERT INTO companion_applications(id,listing_id,applicant_id) VALUES(?,?,?)",
      )
      .bind(application, listing, b.id),
    db
      .prepare(
        "INSERT INTO rooms(id,listing_id,application_id,shared_segment) VALUES(?,?,?,?)",
      )
      .bind(room, listing, application, segment),
  ]);

  function call(
    actor: { cookie: string },
    path: string,
    method = "GET",
    body?: object,
  ) {
    return fetch(new URL("/api/rooms/" + room + "/" + path, base), {
      method,
      headers: { Cookie: actor.cookie, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
  }
  async function rejectedTicket(ticket: string) {
    return worker.dispatchFetch(
      new URL("/api/rooms/" + room + "/socket", base).href,
      {
        headers: {
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": "nightmate, " + ticket,
        },
      },
    );
  }
  expect((await call(outsider, "socket", "POST")).status).toBe(403);
  const issued = await call(b, "socket", "POST");
  expect(issued.status).toBe(200);
  const { url, ticket } = await issued.json();
  expect(url).not.toContain(ticket);
  const socket = new WebSocket(url, ["nightmate", ticket]);
  try {
    await event(socket, "open");
    expect(socket.protocol).toBe("nightmate");
    expect((await rejectedTicket(ticket)).status).toBe(403);
    const senderTicket = await (await call(a, "socket", "POST")).json();
    const senderSocket = new WebSocket(senderTicket.url, ["nightmate", senderTicket.ticket]);
    await event(senderSocket, "open");
    const next = Promise.all([event(socket, "message"), event(senderSocket, "message")]);
    const sent = await call(a, "messages", "POST", {
      original: "21:00",
      language: "en",
      requestId: randomUUID(),
    });
    expect(sent.status).toBe(200);
    try {
      expect((await next).map(message => message.data)).toEqual(["changed", "changed"]);
    } finally {
      senderSocket.close();
    }
    expect(
      (await (await call(b, "messages?after=0")).json()).messages,
    ).toHaveLength(1);

    // Exercise the proposal views with the production membership view and consent triggers.
    expect((await call(a, "assistance", "PUT", { enabled: true })).status).toBe(
      200,
    );
    expect((await call(b, "assistance", "PUT", { enabled: true })).status).toBe(
      200,
    );
    await call(a, "messages", "POST", {
      original: "21:10",
      language: "en",
      requestId: randomUUID(),
    });
    const proposed = await call(a, "proposals", "POST");
    expect(proposed.status).toBe(200);
    expect((await proposed.json()).proposal.version).toBe(1);
    await Promise.all([
      call(a, "proposals/1/acceptances", "POST"),
      call(b, "proposals/1/acceptances", "POST"),
    ]);
    expect((await (await call(a, "assistance")).json()).agreement.version).toBe(
      1,
    );

    const unused = await (await call(b, "socket", "POST")).json();
    expect(socket.readyState).toBe(WebSocket.OPEN);
    const probeTicket = await (await call(b, "socket", "POST")).json();
    const probe = await watchCloseFrame(probeTicket.url, probeTicket.ticket);
    try {
      expect((await call(a, "block", "POST", {})).status).toBe(200);
      expect(await probe.frame).toBe(1008);
    } finally {
      probe.dispose();
    }
    expect((await rejectedTicket(unused.ticket)).status).toBe(403);
    expect((await call(b, "socket", "POST")).status).toBe(403);
    expect((await call(b, "messages")).status).toBe(403);
  } finally {
    socket.close();
  }
}, 45000);
