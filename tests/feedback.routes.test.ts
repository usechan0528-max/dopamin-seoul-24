import { expect, it, vi, afterEach } from "vitest";
import { GET, POST } from "./legacy/src/app/api/plans/[id]/feedback/route";
import * as db from "./legacy/src/services/supabase";
import { readFeedbackSignals } from "./legacy/src/services/visit-feedback";

const context = { params: Promise.resolve({ id: crypto.randomUUID() }) };
const url = "http://localhost/api/plans/test/feedback";
afterEach(() => vi.restoreAllMocks());
it("authenticates reads and writes before accessing a private visit", async () => {
  for (const handler of [GET, POST]) {
    const response = await handler(new Request(url), context);
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  }
});
it("rejects out-of-range stars before writing", async () => {
  const rpc = vi.fn();
  vi.spyOn(db, "getRequestSupabase").mockResolvedValue({client: {rpc}, user:{id:"owner"}} as unknown as Awaited<ReturnType<typeof db.getRequestSupabase>>);
  const response = await POST(new Request(url, {method:"POST",body:JSON.stringify({
    baseVersion:1, action:"save",segmentId:"meal",rating:6
  })}), context);
  expect(response.status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

const matchingVisit = { data: [{ rating: 4 }], error: null };
const failedQuery = { data: null, error: { message: "query failed" } };

function signalSession(strollResult = vi.fn().mockResolvedValue(matchingVisit),
  walkingResult = vi.fn().mockResolvedValue({ data: [{ rating: 2 }], error: null })) {
  const from = vi.fn(() => ({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    gte: strollResult,
    lte: walkingResult,
  }));
  const userId = crypto.randomUUID();
  const session = { client: { from }, user: { id: userId } } as unknown as
    Parameters<typeof readFeedbackSignals>[0];
  return { session, from, userId };
}

it.each(["stroll", "long_walk"])("falls back when only the %s query reports an error", async (reason) => {
  const { session } = signalSession(
    vi.fn().mockResolvedValue(reason === "stroll" ? failedQuery : matchingVisit),
    vi.fn().mockResolvedValue(reason === "long_walk" ? failedQuery : { data: [{ rating: 2 }], error: null }),
  );
  await expect(readFeedbackSignals(session)).resolves.toBeUndefined();
});

it("falls back when a network exception rejects a feedback query", async () => {
  const { session } = signalSession(vi.fn().mockRejectedValue(new TypeError("fetch failed")));
  await expect(readFeedbackSignals(session)).resolves.toBeUndefined();
});

it("filters each feedback signal query by the authenticated owner's ID", async () => {
  const { session, from, userId } = signalSession();
  await expect(readFeedbackSignals(session)).resolves.toEqual({ stroll: true, shortWalk: true });
  expect(from).toHaveBeenCalledTimes(2);
  for (const query of from.mock.results) {
    expect(query.value.eq).toHaveBeenCalledWith("owner_id", userId);
  }
});
