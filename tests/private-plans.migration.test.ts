import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("applies private-plans migration and enforces owner reads, atomic versions and replay", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth;
      create role anon; create role authenticated; create role service_role bypassrls;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated;`);
    await db.exec(
      await readFile(
        "supabase/migrations/202611270400_private_plans.sql",
        "utf8",
      ),
    );
    const a = randomUUID(),
      b = randomUUID();
    await db.query("insert into auth.users values ($1), ($2)", [a, b]);
    await db.exec("set role service_role");
    const write = async (
      owner: string,
      plan: string | null,
      req: string,
      base: number,
      selected: unknown = null,
    ) =>
      (
        await db.query<{
          value: {
            id: string;
            version: number;
            code?: string;
            currentVersion?: number;
          };
        }>("select public.write_private_plan($1,$2,$3,$4,$5) as value", [
          owner,
          plan,
          req,
          base,
          JSON.stringify({ snapshotId: "test", selected }),
        ])
      ).rows[0].value;
    const req = randomUUID();
    const first = await write(a, null, req, 0);
    expect(first.version).toBe(1);
    expect(await write(a, null, req, 0)).toEqual(first);
    const select = randomUUID();
    expect((await write(a, first.id, select, 1, "meal")).version).toBe(2);
    expect((await write(a, first.id, select, 1, "meal")).version).toBe(2);
    expect(await write(a, first.id, randomUUID(), 1)).toEqual({
      code: "version_conflict",
      currentVersion: 2,
    });
    expect(await write(b, first.id, randomUUID(), 2)).toEqual({
      code: "not_found",
    });
    await db.exec("reset role; set role authenticated");
    for (const owner of [a, b]) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
        owner,
      ]);
      const rows = (
        await db.query(
          "select state->>'selected' as selected from public.private_plans",
        )
      ).rows;
      expect(rows).toEqual(owner === a ? [{ selected: "meal" }] : []);
      expect(
        (await db.query("select version from public.private_plan_versions"))
          .rows,
      ).toHaveLength(owner === a ? 2 : 0);
    }
    await expect(write(a, first.id, randomUUID(), 2)).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      db.exec("update public.private_plans set version=5"),
    ).rejects.toThrow(/permission denied/);
  } finally {
    await db.close();
  }
}, 30000);
