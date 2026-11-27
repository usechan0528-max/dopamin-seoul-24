import { createClient } from "@supabase/supabase-js";

export class SupabaseRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const options = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};

function connect(key: string | undefined, token?: string) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !key) throw new SupabaseRequestError(503, "storage_unavailable");
  return createClient(url, key, {
    ...options,
    global: token
      ? { headers: { Authorization: `Bearer ${token}` } }
      : undefined,
  });
}

export async function getRequestSupabase(request: Request) {
  const token = /^Bearer ([^\s]+)$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!token) throw new SupabaseRequestError(401, "authentication_required");
  const client = connect(
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    token,
  );
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) {
    if (error && (!error.status || error.status >= 500))
      throw new SupabaseRequestError(503, "auth_unavailable");
    throw new SupabaseRequestError(401, "invalid_session");
  }
  return { client, user: data.user };
}

export function getServerSupabase() {
  return connect(process.env.SUPABASE_SERVICE_ROLE_KEY);
}
