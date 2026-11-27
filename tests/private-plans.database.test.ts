import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

// Set all three TEST variables for a disposable Supabase project with this migration.
const url = process.env.TEST_SUPABASE_URL;
const key = process.env.TEST_SUPABASE_ANON_KEY;
const secret = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
describe.skipIf(!url || !key || !secret)(
  "private-plans isolated Supabase",
  () => {
    it("restores only A's plan, replays writes and keeps the selection after a stale edit", async () => {
      const options = {
        auth: { persistSession: false, autoRefreshToken: false },
      };
      const admin = createClient(url!, secret!, options);
      const a = createClient(url!, key!, options);
      const b = createClient(url!, key!, options);
      const users: string[] = [];
      try {
        for (const client of [a, b]) {
          const { data, error } = await client.auth.signInAnonymously();
          expect(error).toBeNull();
          users.push(data.user!.id);
        }
        const state = {
          snapshotId: "fixture",
          result: { candidates: [{ id: "meal" }] },
          selected: null,
        };
        const args = {
          p_owner: users[0],
          p_plan: null,
          p_request: randomUUID(),
          p_base: 0,
          p_state: state,
        };
        const call = async (params: Record<string, unknown>) => {
          const { data, error } = await admin.rpc("write_private_plan", params);
          expect(error).toBeNull();
          return data;
        };
        const [first, replay] = await Promise.all([call(args), call(args)]);
        expect(first).toEqual(replay);
        const id = first.id;
        const mutation = {
          ...args,
          p_plan: id,
          p_base: 1,
          p_request: randomUUID(),
          p_state: { ...state, selected: { id: "meal" } },
        };
        expect((await call(mutation)).version).toBe(2);
        expect((await call(mutation)).version).toBe(2);
        expect(await call({ ...mutation, p_request: randomUUID() })).toEqual({
          code: "version_conflict",
          currentVersion: 2,
        });
        expect(await call({ ...mutation, p_owner: users[1] })).toEqual({
          code: "not_found",
        });
        expect(
          (await a.from("private_plans").select("state").eq("id", id).single())
            .data?.state.selected.id,
        ).toBe("meal");
        for (const table of ["private_plans", "private_plan_versions"]) {
          expect(
            (
              await b
                .from(table)
                .select("*")
                .eq(table === "private_plans" ? "id" : "plan_id", id)
            ).data,
          ).toEqual([]);
        }
        expect(
          (await b.rpc("write_private_plan", mutation)).error,
        ).toBeTruthy();
        expect(
          (await b.from("private_plans").update({ version: 8 }).eq("id", id))
            .error,
        ).toBeTruthy();
        expect(
          (
            await a
              .from("private_plan_versions")
              .select("version")
              .eq("plan_id", id)
          ).data,
        ).toHaveLength(2);
      } finally {
        for (const id of users) await admin.auth.admin.deleteUser(id);
      }
    });
  },
);
