import type { Ai, RateLimit } from "@cloudflare/workers-types";
import { expect, it, vi } from "vitest";
import { transcribeRequest } from "../worker/transcribe";

function recording() {
  const form = new FormData();
  form.set("audio", new Blob(["recording"], { type: "audio/webm;codecs=opus" }), "speech.webm");
  form.set("locale", "zh-TW");
  return new Request("https://example.test/api/transcribe", { method: "POST", body: form });
}

it("transcribes browser audio with the Worker binding in the original language", async () => {
  const run = vi.fn().mockResolvedValue({ text: "  去首爾。 " });
  const limiter = { limit: vi.fn().mockResolvedValue({ success: true }) } as unknown as RateLimit;
  const response = await transcribeRequest(recording(), "user", limiter, { run } as unknown as Ai);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: "去首爾。" });
  expect(run).toHaveBeenCalledWith("@cf/openai/whisper-large-v3-turbo", {
    audio: Buffer.from("recording").toString("base64"), task: "transcribe", language: "zh", vad_filter: true,
  });
});


it.each([
  ["silence", 422, "empty_transcription"],
  ["outage", 503, "transcription_failed"],
  ["limited", 429, "too_many_requests"],
] as const)("handles %s from the Worker path", async (scenario, status, error) => {
  const run = scenario === "outage"
    ? vi.fn().mockRejectedValue(new Error("unavailable"))
    : vi.fn().mockResolvedValue({ text: "" });
  const limiter = { limit: vi.fn().mockResolvedValue({ success: scenario !== "limited" }) } as unknown as RateLimit;
  const result = await transcribeRequest(recording(), "user", limiter, {run} as unknown as Ai);
  expect(result.status).toBe(status);
  expect(await result.json()).toMatchObject({error});
  expect(run).toHaveBeenCalledTimes(scenario === "limited" ? 0 : 1);
});