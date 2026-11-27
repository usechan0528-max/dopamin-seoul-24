import { transcribe } from "@/services/language-input";
import { isLanguageLocale } from "@/types/language";
import {
  getRequestSupabase,
  SupabaseRequestError,
} from "../../../services/supabase";

const multipartLimit = 8 * 1024 * 1024 + 65536;
const windows = new Map<string, { until: number; count: number }>();

function takeSlot(userId: string) {
  const now = Date.now();
  // Windows are inserted in expiration order and never extended.
  for (const [id, window] of windows) {
    if (window.until > now) break;
    windows.delete(id);
  }
  const window = windows.get(userId) ?? { until: now + 60000, count: 0 };
  if (window.count >= 6) return false;
  window.count++;
  windows.set(userId, window);
  return true;
}

export async function POST(request: Request): Promise<Response> {
  const invalid = () =>
    Response.json(
      { error: "invalid_audio_input", retryable: false },
      { status: 400 },
    );
  let userId: string;
  try {
    userId = (await getRequestSupabase(request)).user.id;
  } catch (error) {
    const known = error instanceof SupabaseRequestError;
    const status = known ? error.status : 503;
    return Response.json(
      {
        error: known ? error.code : "auth_unavailable",
        retryable: status >= 500,
      },
      { status },
    );
  }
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
  if (!takeSlot(userId))
    return Response.json(
      { error: "too_many_requests", retryable: true },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  try {
    return Response.json(await transcribe(audio, locale), {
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
