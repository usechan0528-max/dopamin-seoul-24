"use client";

let opening: Promise<void> | undefined;
async function open() {
  const response = await fetch("/api/session", {
    method: "POST",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Anonymous session unavailable");
}
export function ensureAnonymousSession(): Promise<void> {
  // A second tab must finish the first tab's cookie exchange before opening a session.
  opening ??= (
    navigator.locks
      ? navigator.locks.request("nightmate-session", open)
      : open()
  )
    .then(() => undefined)
    .catch((error) => {
      opening = undefined;
      throw error;
    });
  return opening;
}
