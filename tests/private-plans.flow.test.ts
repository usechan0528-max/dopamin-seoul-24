import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { POST as create } from "./legacy/src/app/api/plans/route";
import { GET as restore } from "./legacy/src/app/api/plans/[id]/route";
import { POST as select } from "./legacy/src/app/api/plans/[id]/selections/route";
import { POST as revise } from "./legacy/src/app/api/plans/[id]/revisions/route";

const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_ANON_KEY;
const serviceKey = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
it.skipIf(!url || !key || !serviceKey)(
  "private-plans HTTP owner flow with two anonymous sessions",
  async () => {
    vi.stubEnv("SUPABASE_URL", url);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", serviceKey);
    vi.stubEnv("GEMINI_API_KEY", "");
    const options = {
      auth: { persistSession: false, autoRefreshToken: false },
    };
    const admin = createClient(url!, serviceKey!, options);
    const users: string[] = [];
    async function session() {
      const client = createClient(url!, key!, options);
      const { data, error } = await client.auth.signInAnonymously();
      expect(error).toBeNull();
      users.push(data.user!.id);
      return data.session!.access_token;
    }
    function request(token: string, body?: unknown) {
      return new Request("http://localhost/api/plans", {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }
    try {
      const a = await session(),
        b = await session();
      const input = {
        requestId: randomUUID(),
        locale: "en",
        seoulDate: "2026-11-27",
        text: "Leave Seongsu after 9pm, dinner for 20,000 won, reach Jamsil by 00:30 tomorrow",
      };
      const created = await create(request(a, input));
      const first = await created.json();
      expect(created.status, JSON.stringify(first)).toBe(200);
      expect(first.result.candidates.length).toBeGreaterThan(0);
      expect(await (await create(request(a, input))).json()).toEqual(first);
      const context = { params: Promise.resolve({ id: first.id }) };
      expect((await restore(request(b), context)).status).toBe(404);
      const change = {
        requestId: randomUUID(),
        baseVersion: 1,
        text: "식당 고정. 식사 30분 연장",
        locale: "ko",
      };
      const beforeSelection = await revise(request(a, change), context);
      expect(beforeSelection.status).toBe(409);
      expect(await beforeSelection.json()).toEqual({
        code: "selection_required",
      });
      const pick = {
        requestId: randomUUID(),
        baseVersion: 1,
        candidateId: first.result.candidates[0].id,
      };
      expect((await select(request(b, pick), context)).status).toBe(404);
      expect(
        (await select(request(a, { ...pick, candidateId: "missing" }), context))
          .status,
      ).toBe(400);
      const chosen = await (await select(request(a, pick), context)).json();
      expect(chosen.selected).toEqual(first.result.candidates[0]);
      expect(chosen.version).toBe(2);
      expect(await (await select(request(a, pick), context)).json()).toEqual(
        chosen,
      );
      const stale = await revise(
        request(a, {
          requestId: randomUUID(),
          baseVersion: 1,
          text: "식사 30분 연장",
          locale: "ko",
        }),
        context,
      );
      expect(stale.status).toBe(409);
      expect(await stale.json()).toEqual({
        code: "version_conflict",
        currentVersion: 2,
      });
      expect(await (await restore(request(a), context)).json()).toEqual(chosen);
      const reused = await select(
        request(a, { ...pick, baseVersion: 2 }),
        context,
      );
      expect(reused.status).toBe(409);
      expect(await reused.json()).toEqual({ code: "request_id_reused" });
      const huge = await select(
        request(a, { ...pick, requestId: randomUUID(), baseVersion: 2 ** 31 }),
        context,
      );
      expect(huge.status).toBe(400);
      const revisedResponse = await revise(
        request(a, { ...change, baseVersion: 2 }),
        context,
      );
      const updated = await revisedResponse.json();
      expect(revisedResponse.status, JSON.stringify(updated)).toBe(200);
      expect(updated.version).toBe(3);
      expect(updated.selected).toEqual(chosen.selected);
      const meal = chosen.selected.segments.find(
        (s: { kind: string }) => s.kind === "meal",
      );
      expect(updated.result.candidates.length).toBeGreaterThan(0);
      for (const candidate of updated.result.candidates) {
        expect(candidate.lockedPlaceIds).toContain(meal.from);
        expect(
          candidate.segments.find((s: { kind: string }) => s.kind === "meal")
            .minutes,
        ).toBe(meal.minutes + 30);
      }
      expect(await (await restore(request(a), context)).json()).toEqual(
        updated,
      );
    } finally {
      try {
        for (const id of users) await admin.auth.admin.deleteUser(id);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  },
  30000,
);
