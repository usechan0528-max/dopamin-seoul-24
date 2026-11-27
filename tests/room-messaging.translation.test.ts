import { expect, it, vi, afterEach } from "vitest";
import { POST } from "./legacy/src/app/api/rooms/[id]/messages/[messageId]/translation/route";
import * as storage from "./legacy/src/services/supabase";
import * as language from "@/services/language-input";

afterEach(() => vi.restoreAllMocks());
it("keeps the original when translation fails and never writes failed translation text", async () => {
  const row = { id: "m", language: "ja", original: "入口で", translations: {} };
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const client = { from: () => query };
  vi.spyOn(storage, "getRequestSupabase").mockResolvedValue({
    client,
    user: { id: "user" },
  } as unknown as Awaited<ReturnType<typeof storage.getRequestSupabase>>);
  const admin = vi.spyOn(storage, "getServerSupabase");
  vi.spyOn(language, "translate").mockResolvedValue({
    kind: "error",
    original: row.original,
    retryable: true,
  });
  const response = await POST(
    new Request("http://localhost/", {
      method: "POST",
      body: JSON.stringify({ locale: "ko" }),
    }),
    { params: Promise.resolve({ id: "r", messageId: "m" }) },
  );
  expect(await response.json()).toEqual({ text: null });
  expect(admin).not.toHaveBeenCalled();
  expect(row.original).toBe("入口で");
});
