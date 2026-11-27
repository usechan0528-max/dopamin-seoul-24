import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { readdir, readFile } from "node:fs/promises";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";

test("TC-E2E-06: model 503 falls back to the fixture in the browser", async ({ page }) => {
  const bundle = await build({
    entryPoints: ["worker/index.ts"], bundle: true, write: false, format: "esm",
    platform: "neutral", mainFields: ["module", "main"], external: ["node:*"],
    tsconfig: "worker/tsconfig.json",
    define: {
      "process.env.GEMINI_API_KEY": JSON.stringify("fixture-only"),
      "process.env.NIGHTMATE_LANGUAGE_MODEL": JSON.stringify("offline-test"),
    },
  });
  const calls: string[] = [];
  const worker = new Miniflare({
    modules: true, script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-07-30", compatibilityFlags: ["nodejs_compat"],
    d1Databases: ["DB"], durableObjects: { ROOMS: { className: "RoomEvents", useSQLite: true } },
    outboundService(request: {url: string}) {
      calls.push(new URL(request.url).pathname);
      return new WorkerResponse(null, { status: 503 });
    },
  });
  try {
    const db = await worker.getD1Database("DB");
    for (const migration of (await readdir("worker/migrations")).filter(f => f.endsWith(".sql")).sort()) {
      const sql = await readFile("worker/migrations/" + migration, "utf8");
      for (const statement of unstable_splitSqlQuery(sql)) await db.prepare(statement).run();
    }
    // Route only the app API to a fresh Worker whose model transport always returns 503.
    await page.route("**/api/**", async route => {
      const req = route.request();
      const method = req.method();
      const result = await worker.dispatchFetch(req.url(), {
        method, headers: await req.allHeaders(), body: method === "POST" ? req.postData() : undefined,
      });
      await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: await result.text() });
    });
    await page.goto("/");
    await page.getByRole("button", {name:"추천 코스"}).click();
    await page.getByRole("button", {name:"예시로 채우기"}).click();
    await page.getByRole("button", {name:"일정 찾기"}).click();
    await expect(page.getByRole("button", {name:"이 일정 저장"})).toHaveCount(2);
    await expect(page.getByRole("heading", {name:"시연 식당 A"})).toBeVisible();
    expect(calls).toEqual(["/v1beta/models/offline-test:generateContent"]);
  } finally {
    await worker.dispose();
  }
});
