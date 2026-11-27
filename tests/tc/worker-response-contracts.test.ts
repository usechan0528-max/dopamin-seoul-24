import { afterEach, expect, it, vi } from "vitest";
import worker from "../../worker/index";
import * as realtime from "../../worker/realtime";
import type { Env } from "../../worker/env";
import { transcribeRequest } from "../../worker/transcribe";
import type { Ai, RateLimit } from "@cloudflare/workers-types";

afterEach(() => { vi.restoreAllMocks(); });

it("TC-SES-16: preserves the 101 response object and its upgrade headers", async () => {
  // Node's Response constructor supports final responses only. The DO integration
  // suite separately exercises the real WebSocket handshake in workerd.
  const upgrade = { status: 101, headers: new Headers({ "Sec-WebSocket-Protocol": "nightmate" }) } as Response;
  vi.spyOn(realtime, "connectRoom").mockResolvedValue(upgrade);
  const request = new Request("https://nightmate.test/api/rooms/" + crypto.randomUUID() + "/socket");
  expect(await worker.fetch(request, {} as Env)).toBe(upgrade);
  expect([...upgrade.headers]).toEqual([["sec-websocket-protocol", "nightmate"]]);
});

it("TC-STT-02: an anonymous recording is rejected before either binding is called", async () => {
  const run = vi.fn();
  const limit = vi.fn();
  const response = await worker.fetch(
    new Request("https://nightmate.test/api/transcribe", { method: "POST", body: new FormData() }),
    { AI: { run }, SPEECH_LIMIT: { limit } } as unknown as Env,
  );
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ code: "authentication_required" });
  expect(run).not.toHaveBeenCalled();
  expect(limit).not.toHaveBeenCalled();
});

it("TC-STT-03/04: oversized declared length leaves the body unread, streamed excess cancels its source", async () => {
  const limit = vi.fn();
  const run = vi.fn();
  const header = new Request("https://nightmate.test/api/transcribe", {
    method: "POST", headers: { "Content-Length": String(9 * 1024 * 1024) }, body: "small body",
  });
  const transcribe = (request: Request) => transcribeRequest(request, "user", { limit } as RateLimit, { run } as unknown as Ai);
  expect((await transcribe(header)).status).toBe(413);
  expect(header.bodyUsed).toBe(false);

  const cancel = vi.fn();
  const chunk = new Uint8Array(1024 * 1024);
  let chunks = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk);
      if (++chunks === 16) controller.close();
    },
    cancel,
  });
  const init = { method: "POST", duplex: "half", headers: { "Content-Type": "multipart/form-data; boundary=x" }, body: stream };
  const response = await transcribe(new Request(header.url, init));
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ error: "audio_too_large" });
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
  expect(chunks).toBeLessThan(16);
  expect(limit).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});
