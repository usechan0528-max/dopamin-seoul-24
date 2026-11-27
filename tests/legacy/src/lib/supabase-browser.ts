"use client";

import { createClient, type Session } from "@supabase/supabase-js";

let browser: ReturnType<typeof createClient> | undefined;
let pending: Promise<Session> | undefined;

export function getBrowserSupabase() {
  if (!browser) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) throw new Error("Supabase configuration missing");
    browser = createClient(url, key);
  }
  return browser;
}

async function restoreOrSignIn() {
  const { auth } = getBrowserSupabase();
  const existing = await auth.getSession();
  if (existing.error) throw existing.error;
  if (existing.data.session) return existing.data.session;
  const { data, error } = await auth.signInAnonymously();
  if (error || !data.session)
    throw error ?? new Error("Anonymous session unavailable");
  return data.session;
}

export function getAnonymousSession() {
  pending ??= restoreOrSignIn().finally(() => {
    pending = undefined;
  });
  return pending;
}
