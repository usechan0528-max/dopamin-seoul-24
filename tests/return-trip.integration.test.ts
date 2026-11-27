import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { expect, it, vi } from "vitest";
import { POST as createPlan } from "./legacy/src/app/api/plans/route";
import { POST as selectPlan } from "./legacy/src/app/api/plans/[id]/selections/route";
import {
  POST as writeFeedback,
  GET as readFeedback,
} from "./legacy/src/app/api/plans/[id]/feedback/route";
import { translate } from "../src/components/traveler/labels";
import type { PrivatePlan } from "@/types/private-plan";

const databaseUrl = "http://supabase.test";
const serviceKey = "test-service";

// Replace only Auth's test identities and the PostgREST HTTP-to-SQL transport.
// PostgreSQL executes the shipped policies and RPCs for every read and write.
function transport(db: PGlite, users: string[]): typeof fetch {
  function identifier(name: string) {
    if (!/^[a-z_]+$/.test(name))
      throw new Error("Unexpected SQL identifier " + name);
    return '"' + name + '"';
  }
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
    if (url.origin !== databaseUrl) throw new Error("Unexpected test origin");
    if (url.pathname === "/auth/v1/user" && users.includes(token ?? ""))
      return Response.json({
        id: token,
        aud: "authenticated",
        role: "authenticated",
      });
    if (!token || (!users.includes(token) && token !== serviceKey))
      return Response.json({ message: "invalid session" }, { status: 401 });
    return db.transaction(async (tx) => {
      if (token === serviceKey) await tx.exec("set local role service_role");
      else {
        await tx.exec("set local role authenticated");
        await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [
          token,
        ]);
      }
      const name = url.pathname.split("/").at(-1)!;
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const params: Record<string, unknown> = await request.json();
        const args = Object.keys(params).map(
          (key, i) => identifier(key) + " => $" + (i + 1),
        );
        const { rows } = await tx.query<{ value: unknown }>(
          "select public." +
            identifier(name) +
            "(" +
            args.join(",") +
            ") value",
          Object.values(params),
        );
        return Response.json(rows[0].value);
      }
      if (
        request.method !== "GET" ||
        !["private_plans", "visit_feedback", "private_plan_versions"].includes(
          name,
        )
      )
        throw new Error("Unexpected resource " + url.pathname);
      const columns = url.searchParams
        .get("select")!
        .split(",")
        .map((c) => identifier(c.trim()));
      const values: string[] = [];
      const clauses: string[] = [];
      const operators: Record<string, string> = {
        eq: "=",
        gte: ">=",
        lte: "<=",
      };
      for (const [field, filter] of url.searchParams) {
        if (field === "select" || field === "limit") continue;
        const [predicate, value] = filter.split(".");
        if (!operators[predicate]) throw new Error("Unknown PostgREST filter");
        values.push(value);
        clauses.push(
          identifier(field) + operators[predicate] + "$" + values.length,
        );
      }
      const limit = url.searchParams.get("limit");
      let sql =
        "select " + columns.join(",") + " from public." + identifier(name);
      if (clauses.length) sql += " where " + clauses.join(" and ");
      if (limit !== null) {
        values.push(limit);
        sql += " limit $" + values.length;
      }
      return Response.json((await tx.query(sql, values)).rows);
    });
  };
}

it("uses a saved private visit on the next trip, honors today's request and forgets a deleted review", async () => {
  const db = new PGlite();
  const a = randomUUID(),
    b = randomUUID();
  try {
    await db.exec(`create schema auth;
      create role anon; create role authenticated; create role service_role bypassrls;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated;`);
    for (const migration of [
      "202611270400_private_plans.sql",
      "202611271300_visit_feedback.sql",
    ])
      await db.exec(await readFile("supabase/migrations/" + migration, "utf8"));
    await db.query("insert into auth.users values ($1),($2)", [a, b]);
    vi.stubEnv("SUPABASE_URL", databaseUrl);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", serviceKey);
    vi.stubGlobal("fetch", transport(db, [a, b]));

    function request(user: string, body?: Record<string, unknown>) {
      return new Request("http://nightmate.test/api/plans", {
        method: body ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + user,
          "content-type": "application/json",
        },
        body: body && JSON.stringify(body),
      });
    }
    async function json(response: Response) {
      const payload = await response.json();
      expect(response.status, JSON.stringify(payload)).toBe(200);
      return payload;
    }
    const example = translate("ko", "example");
    async function trip(
      user: string,
      text: string,
      useFeedback = true,
    ): Promise<PrivatePlan> {
      return json(
        await createPlan(
          request(user, {
            requestId: randomUUID(),
            text,
            useFeedback,
            locale: "ko",
            seoulDate: "2026-11-27",
          }),
        ),
      );
    }
    const first = await trip(a, example);
    const context = { params: Promise.resolve({ id: first.id }) };
    const selected: PrivatePlan = await json(
      await selectPlan(
        request(a, {
          requestId: randomUUID(),
          candidateId: first.result.candidates[0].id,
          baseVersion: first.version,
        }),
        context,
      ),
    );
    const segment = selected.selected!.segments.find(
      (s) => s.kind === "stroll",
    )!;
    const target = { baseVersion: selected.version, segmentId: segment.id };
    await json(
      await writeFeedback(
        request(a, { ...target, action: "complete" }),
        context,
      ),
    );
    await json(
      await writeFeedback(
        request(a, {
          ...target,
          action: "save",
          rating: 5,
          reason: "stroll",
          note: "Loved the walk.",
        }),
        context,
      ),
    );
    expect(
      (await json(await readFeedback(request(a), context))).visits,
    ).toMatchObject([{ rating: 5, reason: "stroll" }]);
    expect(
      (await json(await readFeedback(request(b), context))).visits,
    ).toEqual([]);

    // At 22:50 dinner A has no time for a stroll, while dinner B still does.
    const late = example.replace("22:15", "22:50");
    const baseline = (await trip(b, late)).result;
    expect(baseline.candidates[0].id).toBe("dinner");
    const personalized = (await trip(a, late)).result;
    expect(personalized.candidates[0]).toMatchObject({
      id: "stroll",
      feedbackReason: "stroll",
    });
    expect((await trip(a, late, false)).result).toEqual(baseline);
    expect(
      (await trip(a, "22시 이후 성수 출발, 식사 2만원, 다음날 00:15까지 잠실"))
        .result.candidates[0].id,
    ).toBe("dinner");

    await json(
      await writeFeedback(request(a, { ...target, action: "delete" }), context),
    );
    expect((await trip(a, late)).result).toEqual(baseline);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await db.close();
  }
}, 30000);
