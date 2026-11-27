import { ensureAnonymousSession } from "@/lib/anonymous-session";
export class CompanionError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  try {
    await ensureAnonymousSession();
  } catch {
    throw new CompanionError(
      503,
      "동행 서비스에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.",
    );
  }
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  }).catch(() => {
    throw new CompanionError(0, "연결을 확인해 주세요.");
  });
  if (!response.ok)
    throw new CompanionError(
      response.status,
      response.status === 409
        ? "모집이 마감됐어요."
        : response.status === 403
          ? "이 방의 대화가 종료됐어요."
          : "요청을 처리하지 못했어요. 다시 시도해 주세요.",
    );
  return response.json();
}
export function requestId() {
  // randomUUID requires HTTPS. getRandomValues also works on a local Wi-Fi HTTP origin.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
export function seoulTime(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(date));
}
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "연결을 확인해 주세요.";
}
