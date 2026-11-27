import { expect as baseExpect, test } from "@playwright/test";
import { publishMeal, seedMeal, startSession } from "./worker-room-fixture";
import { locales, translate, type Locale } from "../../src/components/traveler/labels";

const expect = baseExpect.configure({ timeout: 20_000 });

test("TC-UI-05 & TC-UI-06: retry reuses requestId; editing input issues a new requestId", async ({
  page,
}) => {
  const seenIds: string[] = [];
  let committedId: string | undefined;
  let failOnce = true;
  await page.route("**/api/plans", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const payload = route.request().postDataJSON() as { requestId: string };
    seenIds.push(payload.requestId);
    if (failOnce) {
      failOnce = false;
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      if (!committedId) committedId = (await committed.json()).id;
      return route.abort("connectionreset");
    }
    return route.continue();
  });

  await page.goto("/");
  await page.getByRole("button", { name: "추천 코스" }).click();
  await page.getByRole("button", { name: "예시로 채우기" }).click();
  await page.getByRole("button", { name: "일정 찾기" }).click();
  await expect(page.getByRole("button", { name: "다시 시도" })).toBeVisible();
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(page.getByRole("button", { name: "이 일정 저장" })).toHaveCount(2);
  expect(seenIds).toHaveLength(2);
  expect(seenIds[0]).toBe(seenIds[1]);

  expect(await page.evaluate(() => localStorage.getItem("nightmate.activePlan"))).toBe(committedId);
  // TC-UI-06: 입력 변경 시 새 requestId 발급
  const input = page.getByLabel("하고 싶은 일", { exact: true });
  const current = await input.inputValue();
  failOnce = true;
  await input.fill(current.replace("20000", "19500"));
  await page.getByRole("button", { name: "일정 찾기" }).click();
  await expect(page.getByRole("button", { name: "다시 시도" })).toBeVisible();
  await input.fill(current.replace("20000", "19000"));
  await page.getByRole("button", { name: "일정 찾기" }).click();
  await expect(page.getByRole("button", { name: "이 일정 저장" })).toHaveCount(2);
  await expect.poll(() => seenIds.length).toBe(4);
  expect(seenIds[3]).not.toBe(seenIds[2]);
});

test("TC-UI-08: 409 completed_segment_changed shows locked notice without reload or retry", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "추천 코스" }).click();
  await page.getByRole("button", { name: "예시로 채우기" }).click();
  await page.getByRole("button", { name: "일정 찾기" }).click();
  await expect(page.getByRole("button", { name: "이 일정 저장" })).toHaveCount(2);

  const restores: string[] = [];
  page.on("request", r => { if (r.method() === "GET" && /\/api\/plans\/[^/]+$/.test(r.url())) restores.push(r.url()); });
  await page.route("**/api/plans/*/selections", async (route) => {
    await route.fulfill({
      status: 409,
      json: { code: "completed_segment_changed", currentVersion: 2 },
    });
  });

  await page.getByRole("button", { name: "이 일정 저장" }).first().click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "이미 완료한 구간은 바꿀 수 없습니다",
  );
  await expect(page.getByRole("button", { name: "다시 시도" })).toHaveCount(0);
  expect(restores).toEqual([]);
});

test("TC-UI-19 & TC-E2E-07: 375px width has no horizontal overflow and 5 locales match cost/arrival", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const results: string[] = [];
  for (const locale of locales) {
    const t = (key: Parameters<typeof translate>[1]) =>
      translate(locale as Locale, key);
    await page.goto("/");
    await page.locator("select#display-language").selectOption(locale);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: t("recommendedCourse") }).click();
    await page.getByRole("button", { name: t("sample") }).click();
    const [created] = await Promise.all([
      page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/plans" &&
          r.request().method() === "POST",
      ),
      page.getByRole("button", { name: t("submit") }).click(),
    ]);
    const body = (await created.json()) as {
      result: {
        candidates: { id: string; totalCostWon: number; arrivalAt: string; segments: {to: string}[] }[];
      };
    };
    expect(body.result.candidates).toHaveLength(2);
    results.push(
      JSON.stringify(
        body.result.candidates.map((c) => [c.id, c.totalCostWon, c.arrivalAt, c.segments.map(s => s.to)]),
      ),
    );
  }
  expect(new Set(results).size).toBe(1);
});

test("TC-CHT-21, TC-UI-14, TC-UI-15, TC-UI-18, TC-E2E-03~05: XSS escape, offline 3 messages, translation error, consent gate, zh-CN/zh-TW match", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const contexts = await Promise.all([
    browser.newContext({ baseURL, viewport: { width: 375, height: 812 } }),
    browser.newContext({ baseURL, viewport: { width: 375, height: 812 } }),
    browser.newContext({ baseURL, viewport: { width: 375, height: 812 } }),
  ]);
  try {
    await Promise.all(contexts.map(startSession));
    const { planId, meal } = await seedMeal(contexts[0]);
    const listing = await publishMeal(contexts[0], planId, meal.id, 60_000);
    const app = await contexts[1].request.post(
      "/api/listings/" + listing + "/applications",
    );
    const approval = await contexts[0].request.post(
      "/api/applications/" + (await app.json()).id + "/approval",
    );
    const roomId = (await approval.json()).roomId as string;

    // TC-E2E-04: 제3자 세션은 개인 일정 API와 방 접근 모두 거부
    const outsiderPlan = await contexts[2].request.get("/api/plans/" + planId);
    expect(outsiderPlan.status()).toBe(404);
    const outsiderRoom = await contexts[2].request.get(
      "/api/rooms/" + roomId + "/messages?after=0",
    );
    expect(outsiderRoom.status()).toBe(403);

    const [a, b] = await Promise.all([
      contexts[0].newPage(),
      contexts[1].newPage(),
    ]);
    await a.goto("/rooms/" + roomId);
    await b.goto("/rooms/" + roomId);
    await expect(a.getByText("실시간 연결됨")).toBeVisible();
    await expect(b.getByText("실시간 연결됨")).toBeVisible();

    // TC-E2E-03 part 1: 한쪽만 도움 켜고 메시지 → 제안 생성 없음
    await a.getByRole("checkbox").click();
    await expect(a.getByRole("checkbox")).toBeChecked();
    await a.getByLabel("메시지", { exact: true }).fill("20:40");
    await a.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(b.getByText("20:40", { exact: true })).toBeVisible();
    await expect(a.getByTestId("proposal")).toHaveCount(0);

    // TC-CHT-21: <script> 문자열이 실행되지 않고 텍스트로 표시됨
    const xssPayload = "<script>window.__xss=1</script>";
    await a.getByLabel("메시지", { exact: true }).fill(xssPayload);
    await a.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(b.getByText(xssPayload, { exact: true })).toBeVisible();
    expect(await b.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined();

    // TC-UI-14: 번역 실패 시 안내 표시 및 원문 유지
    await b.getByLabel("내 대화 언어").selectOption("en");
    await b.route("**/translation", (route) =>
      route.fulfill({ status: 200, json: { text: null } }),
    );
    await b.getByRole("button", { name: "Show translation" }).first().click();
    await expect(b.getByRole("main").getByRole("alert")).toContainText("Translation unavailable");
    await expect(b.getByText("20:40", { exact: true })).toBeVisible();
    await b.unroute("**/translation");

    // TC-E2E-05: 한쪽 오프라인 → 상대가 메시지 3개 → 다시 온라인 → 누락 없이 순서대로 표시
    await contexts[1].setOffline(true);
    for (const msg of ["첫번째-오프라인", "두번째-오프라인", "세번째-오프라인"]) {
      await a.getByLabel("메시지", { exact: true }).fill(msg);
      await a.getByRole("button", { name: "보내기", exact: true }).click();
      await expect(a.getByText(msg, { exact: true })).toBeVisible();
    }
    await contexts[1].setOffline(false);
    await expect(b.getByText("세번째-오프라인", { exact: true })).toBeVisible();
    const order = await b.locator("ol li p[lang]").allTextContents();
    expect(order.slice(-3)).toEqual([
      "첫번째-오프라인",
      "두번째-오프라인",
      "세번째-오프라인",
    ]);

    // TC-E2E-03 part 2 & TC-UI-18: 양쪽 켬 → "9시 이후" → 합의 후 zh-CN / zh-TW 동일 ID·시각 확인
    await b.getByRole("checkbox").click();
    await expect(b.getByRole("checkbox")).toBeChecked();
    await a.getByLabel("메시지", { exact: true }).fill("9시 이후");
    await a.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(a.getByTestId("proposal")).toHaveAttribute("data-version", "1");
    await a.getByTestId("proposal").getByRole("button", { name: /수락$/ }).click();
    await expect(b.getByTestId("proposal")).toContainText("1/2");
    await expect(b.getByTestId("agreement")).toHaveCount(0);
    await a.getByLabel("메시지", { exact: true }).fill("21:10");
    await a.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(b.getByTestId("proposal")).toHaveAttribute("data-version", "2");
    const stale = await contexts[1].request.post("/api/rooms/" + roomId + "/proposals/1/acceptances");
    expect(stale.status()).toBe(409);
    expect((await stale.json()).proposal.version).toBe(2);
    await expect(b.getByTestId("agreement")).toHaveCount(0);
    await Promise.all([
      a.getByTestId("proposal").getByRole("button", { name: /수락$/ }).click(),
      b.getByTestId("proposal").getByRole("button", { name: /Accept$/ }).click(),
    ]);
    await expect(b.getByTestId("agreement")).toBeVisible();

    await b.getByLabel("My chat language").selectOption("zh-CN");
    await expect(b.getByTestId("agreement")).toContainText("已确认的约定");
    const cnId = await b.getByTestId("agreement").getAttribute("data-id");
    const cnTime = await b
      .getByTestId("agreement")
      .locator("time")
      .getAttribute("datetime");
    await b.getByLabel("我的聊天语言").selectOption("zh-TW");
    await expect(b.getByTestId("agreement")).toContainText("已確認的約定");
    const twId = await b.getByTestId("agreement").getAttribute("data-id");
    const twTime = await b
      .getByTestId("agreement")
      .locator("time")
      .getAttribute("datetime");
    expect(twId).toBe(cnId);
    expect(twTime).toBe(cnTime);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
