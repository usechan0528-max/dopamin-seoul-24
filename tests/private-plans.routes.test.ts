import { expect, it, vi } from "vitest";
import { POST as create } from "./legacy/src/app/api/plans/route";
import { GET as restore } from "./legacy/src/app/api/plans/[id]/route";

it("requires a session before decoding plan input or loading private state", async () => {
  const request = new Request("http://localhost/api/plans", {
    method: "POST",
    body: "bad input",
  });
  for (const response of [
    await create(request),
    await restore(request, {
      params: Promise.resolve({ id: crypto.randomUUID() }),
    }),
  ]) {
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ code: "authentication_required" });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  }
});

it.each([
  [401, 401, "invalid_session"],
  [500, 503, "auth_unavailable"],
] as const)(
  "handles Auth HTTP %s before querying private state",
  async (upstream, status, code) => {
    vi.stubEnv("SUPABASE_URL", "https://auth.example.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
    const authFetch = vi.fn(async () =>
      Response.json({ message: "Auth error" }, { status: upstream }),
    );
    vi.stubGlobal("fetch", authFetch);
    try {
      const result = await create(
        new Request("http://localhost/api/plans", {
          method: "POST",
          headers: { authorization: "Bearer invalid-session" },
        }),
      );
      expect(result.status).toBe(status);
      expect(await result.json()).toEqual({ code });
      expect(authFetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  },
);
