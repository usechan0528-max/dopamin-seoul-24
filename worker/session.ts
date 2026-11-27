import type { D1Database, RateLimit } from "@cloudflare/workers-types";
const cookieName = "nm_session";
const lifetime = 365 * 86400;

async function digest(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function sessionUser(
  request: Request,
  db: D1Database,
): Promise<string | null> {
  const value = /(?:^|;\s*)nm_session=([a-f0-9]{64})(?:;|$)/.exec(
    request.headers.get("Cookie") ?? "",
  )?.[1];
  if (!value) return null;
  return db
    .prepare(
      "SELECT user_id FROM sessions WHERE token_hash=? AND expires_at > unixepoch()",
    )
    .bind(await digest(value))
    .first<string>("user_id");
}

export async function openAnonymousSession(
  request: Request,
  db: D1Database,
  limiter?: RateLimit,
) {
  const id = await sessionUser(request, db);
  if (id)
    return Response.json(
      { id },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  if (
    limiter &&
    !(
      await limiter.limit({
        key: request.headers.get("CF-Connecting-IP") ?? "local",
      })
    ).success
  ) {
    return Response.json(
      { code: "too_many_sessions" },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }
  const user = crypto.randomUUID();
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  await db
    .prepare(
      "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,unixepoch()+?)",
    )
    .bind(await digest(token), user, lifetime)
    .run();
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return Response.json(
    { id: user },
    {
      headers: {
        "Cache-Control": "private, no-store",
        "Set-Cookie":
          cookieName +
          "=" +
          token +
          "; Path=/api; HttpOnly; SameSite=Lax; Max-Age=" +
          lifetime +
          secure,
      },
    },
  );
}
