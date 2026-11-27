import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("stores one owner-only review per completed visit across plan revisions", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth;
      create role anon; create role authenticated; create role service_role bypassrls;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated;`);
    for (const file of [
      "202611270400_private_plans.sql",
      "202611271300_visit_feedback.sql",
    ])
      await db.exec(await readFile("supabase/migrations/" + file, "utf8"));

    const owner = randomUUID(),
      stranger = randomUUID();
    await db.query("insert into auth.users values ($1), ($2)", [
      owner,
      stranger,
    ]);
    const walk = { id: "walk-a", kind: "walk", minutes: 8 };
    const meal = { id: "meal-b", kind: "meal", minutes: 20 };
    const state = {
      snapshotId: "fixture",
      selected: { segments: [walk, meal] },
    };
    async function write(
      id: string | null,
      version: number,
      selected = state.selected,
    ) {
      await db.exec("reset role; set role service_role");
      return (
        await db.query<{ result: { id: string } }>(
          "select public.write_private_plan($1,$2,$3,$4,$5) result",
          [
            owner,
            id,
            randomUUID(),
            version,
            JSON.stringify({ ...state, selected }),
          ],
        )
      ).rows[0].result.id;
    }
    const id = await write(null, 0);
    const nextTrip = await write(null, 0);
    async function login(user: string) {
      await db.exec("reset role; set role authenticated");
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
        user,
      ]);
    }
    async function visit(
      action: string,
      stars: number | null = null,
      reason: string | null = null,
      note: string | null = null,
      version = 1,
      segment = meal.id,
      planId = id,
    ) {
      return (
        await db.query<{ result: Record<string, unknown> }>(
          "select public.write_visit_feedback($1,$2,$3,$4,$5,$6,$7) result",
          [planId, version, segment, action, stars, reason, note],
        )
      ).rows[0].result;
    }
    await login(owner);
    expect((await visit("save", 5)).code).toBe("completion_required");
    expect((await visit("complete", null, null, null, 1, "unknown")).code).toBe(
      "unknown_segment",
    );
    const completion = await visit("complete");
    expect(await visit("complete")).toEqual(completion);
    expect((await visit("save", 6)).code).toBe("invalid_feedback");
    expect((await visit("save", 1, "stroll")).code).toBe("invalid_feedback");
    expect((await visit("save", 3, null, "a".repeat(141))).code).toBe(
      "invalid_feedback",
    );
    const saved = await visit("save", 2, "wait", "Long queue");
    expect(saved).toMatchObject({
      rating: 2,
      reason: "wait",
      note: "Long queue",
    });
    expect(await visit("save", 2, "wait", "Long queue")).toEqual(saved);
    expect(await visit("complete")).toEqual(saved);

    await login(stranger);
    expect(
      (await db.query("select * from public.visit_feedback")).rows,
    ).toEqual([]);
    expect((await visit("delete")).code).toBe("not_found");
    await expect(db.exec("delete from public.visit_feedback")).rejects.toThrow(
      /permission denied/,
    );

    await expect(
      write(id, 1, { segments: [{ ...walk, minutes: 5 }, meal] }),
    ).rejects.toThrow(/completed/i);
    await write(id, 1);
    await login(owner);
    expect((await visit("delete")).code).toBe("version_conflict");
    expect((await visit("save", 4, null, null, 2)).rating).toBe(4);
    expect((await visit("delete", null, null, null, 2)).rating).toBeNull();
    expect((await visit("save", 5, null, null, 2)).rating).toBe(5);
    await visit("complete", null, null, null, 1, meal.id, nextTrip);
    expect(
      (await db.query("select * from public.visit_feedback")).rows,
    ).toHaveLength(2);
  } finally {
    await db.close();
  }
}, 30000);
