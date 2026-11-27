import { getRequestSupabase, SupabaseRequestError } from "../../../services/supabase";

type Session = Awaited<ReturnType<typeof getRequestSupabase>>;
export type RouteContext = { params: Promise<{ id: string }> };
export async function companionApi(
  request: Request,
  action: (session: Session) => Promise<unknown>,
) {
  try {
    const data = await action(await getRequestSupabase(request));
    return Response.json(data, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    let status = 500;
    if (error instanceof SupabaseRequestError) status = error.status;
    else if (error instanceof SyntaxError || error instanceof TypeError)
      status = 400;
    else if (error && typeof error === "object" && "code" in error) {
      const code = String(error.code);
      if (code === "42501") status = 403;
      else if (code === "P0002") status = 404;
      else if (code === "P0001") status = 409;
      else if (code.startsWith("22") || code.startsWith("23")) status = 400;
    }
    return Response.json(
      {
        error:
          status === 409
            ? "closed"
            : status === 403
              ? "access_denied"
              : status === 503
                ? "storage_unavailable"
                : "request_failed",
      },
      { status },
    );
  }
}
export function value<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data;
}
export function nonempty(input: unknown, max: number): string {
  if (typeof input !== "string" || !input.trim() || input.length > max)
    throw new TypeError("invalid input");
  return input.trim();
}
