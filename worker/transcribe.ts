import type { Ai, RateLimit } from "@cloudflare/workers-types";
import { transcribe } from "../src/services/language-input";
import { isLanguageLocale } from "../src/types/language";
const multipartLimit = 8 * 1024 * 1024 + 65536;
export async function transcribeRequest(
  request: Request,
  userId: string,
  limiter: RateLimit,
  ai: Ai,
): Promise<Response> {
  const invalid = () =>
    Response.json(
      { error: "invalid_audio_input", retryable: false },
      { status: 400 },
    );
  const tooLarge = () =>
    Response.json(
      { error: "audio_too_large", retryable: false },
      { status: 413 },
    );
  if (Number(request.headers.get("content-length")) > multipartLimit)
    return tooLarge();
  if (
    !request.body ||
    !request.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("multipart/form-data")
  )
    return invalid();
  let form: FormData;
  let received = 0;
  try {
    const limited = request.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > multipartLimit)
            throw new RangeError("audio_too_large");
          controller.enqueue(chunk);
        },
      }),
    );
    form = await new Response(limited, { headers: request.headers }).formData();
  } catch {
    return received > multipartLimit ? tooLarge() : invalid();
  }
  const audio = form.get("audio");
  const locale = form.get("locale");
  if (!(audio instanceof Blob) || !isLanguageLocale(locale)) return invalid();
  if (!(await limiter.limit({ key: userId })).success)
    return Response.json(
      { error: "too_many_requests", retryable: true },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  try {
    const transcript = await transcribe(audio, locale, (encodedAudio) =>
      ai.run("@cf/openai/whisper-large-v3-turbo", {
        audio: encodedAudio,
        language: locale.split("-")[0],
        task: "transcribe",
        vad_filter: true,
      }),
    );
    return Response.json(transcript, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof RangeError) return invalid();
    if (error instanceof Error && error.message === "empty_transcription")
      return Response.json(
        { error: "empty_transcription", retryable: true },
        { status: 422 },
      );
    if (
      error instanceof Error &&
      error.message === "language_model_unconfigured"
    )
      return Response.json(
        { error: "language_model_unconfigured", retryable: false },
        { status: 503 },
      );
    return Response.json(
      { error: "transcription_failed", retryable: true },
      { status: 503 },
    );
  }
}
