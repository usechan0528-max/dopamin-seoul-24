import { expect, test } from "@playwright/test";
import { locales, translate } from "../../src/components/traveler/labels";
import { fixture } from "../../data/seoul/fixtures/boundary";
import { plan } from "../../src/lib/itinerary-engine";

const toggleLabels = [
  "후기 기반 알고리즘",
  "Review-based recommendations",
  "レビューに基づくおすすめ",
  "基于评价的推荐",
  "依評價推薦",
];

test("traveler can choose whether to use past reviews in every language", async ({
  page,
}) => {
  await page.goto("/");
  for (const [index, locale] of [
    "ko",
    "en",
    "ja",
    "zh-CN",
    "zh-TW",
  ].entries()) {
    await page.locator("select#display-language").selectOption(locale);
    const toggle = page.getByRole("switch", { name: toggleLabels[index] });
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(toggle).not.toBeChecked();
    await toggle.check();
  }
});

test("saved visits can be reviewed, edited and cleared on a phone", async ({
  page,
}) => {
  const id = "00000000-0000-4000-8000-000000000001";
  await page.route("**/api/session", async (route) => {
    expect(route.request().method()).toBe("POST");
    await route.fulfill({
      json: { ok: true },
      headers: {
        "Set-Cookie":
          "nightmate_test=mobile-review; Path=/; HttpOnly; SameSite=Lax",
      },
    });
  });
  await page.addInitScript(
    (id) => localStorage.setItem("nightmate.activePlan", id),
    id,
  );
  const result = plan(
    {
      startPlaceId: "seongsu",
      destinationId: "jamsil",
      startAt: "2026-11-27T22:15:00+09:00",
      arriveBy: "2026-11-28T00:15:00+09:00",
      budgetWon: 20000,
    },
    fixture,
  );
  const selected = result.candidates[0];
  let visit:
    | {
        segment_id: string;
        rating: number | null;
        reason: string | null;
        note: string | null;
      }
    | undefined;
  let rejectSave = true;
  await page.route("**/api/plans/" + id, (route) =>
    route.fulfill({ json: { id, version: 2, selected, result } }),
  );
  await page.route("**/api/plans/" + id + "/feedback", async (route) => {
    expect((await route.request().allHeaders()).cookie).toContain(
      "nightmate_test=mobile-review",
    );
    if (route.request().method() === "GET")
      return route.fulfill({ json: { visits: visit ? [visit] : [] } });
    const body = route.request().postDataJSON();
    if (body.action === "save" && rejectSave) {
      rejectSave = false;
      return route.fulfill({
        status: 503,
        json: { code: "storage_unavailable" },
      });
    }
    visit = {
      segment_id: body.segmentId,
      rating: body.rating ?? null,
      reason: body.reason ?? null,
      note: body.note ?? null,
    };
    return route.fulfill({ json: { visit } });
  });
  await page.goto("/");
  let row = page.getByRole("listitem").filter({ hasText: "산책" }).first();
  await row.getByRole("button", { name: "방문 완료" }).click();
  for (const locale of locales) {
    await page.locator("select#display-language").selectOption(locale);
    await expect(page.getByLabel(translate(locale, "rating"))).toBeVisible();
    await expect(page.getByLabel(translate(locale, "reason"))).toBeVisible();
    await expect(page.getByLabel(translate(locale, "visitNote"))).toBeVisible();
  }
  await page.locator("select#display-language").selectOption("ko");
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await row.scrollIntoViewIfNeeded();
  await test.info().attach("review-editor-mobile", {
    body: await row.screenshot(),
    contentType: "image/png",
  });
  await row.getByLabel("별점").selectOption("5");
  await row.getByLabel("이유").selectOption("stroll");
  await row.getByLabel("한 줄 후기").fill("서울숲 산책이 좋았어요");
  await row.getByRole("button", { name: "후기 저장" }).click();
  await expect(row.getByRole("alert")).toBeVisible();
  await row.getByRole("button", { name: "후기 저장" }).click();
  await expect(
    row.getByText("서울숲 산책이 좋았어요", { exact: true }),
  ).toBeVisible();
  await row.getByRole("button", { name: "후기 수정" }).click();
  await row.getByLabel("한 줄 후기").fill("분위기가 좋았어요");
  await row.getByRole("button", { name: "후기 저장" }).click();
  await page.reload();
  await expect(
    row.getByText("분위기가 좋았어요", { exact: true }),
  ).toBeVisible();
  const secondId = "00000000-0000-4000-8000-000000000002";
  await page.route("**/api/plans", (route) => {
    const { useFeedback } = route.request().postDataJSON();
    const candidates = result.candidates.map((candidate, index) => ({
      ...candidate,
      feedbackReason:
        useFeedback && visit?.rating && index === 0 ? "stroll" : undefined,
    }));
    return route.fulfill({
      json: {
        id: secondId,
        version: 1,
        selected: null,
        result: { ...result, candidates },
      },
    });
  });
  await page.getByRole("button", { name: "추천 코스" }).click();
  await page.getByRole("button", { name: "예시로 채우기" }).click();
  await page.getByRole("button", { name: "일정 찾기" }).click();
  for (const locale of locales) {
    await page.locator("select#display-language").selectOption(locale);
    await expect(page.getByText(translate(locale, "whyStroll"))).toBeVisible();
  }
  await page.locator("select#display-language").selectOption("ko");
  await page.getByText("지난 방문 일정", { exact: true }).click();
  row = page
    .locator("details[open]")
    .getByRole("listitem")
    .filter({ hasText: "산책" })
    .first();
  await expect(
    row.getByText("분위기가 좋았어요", { exact: true }),
  ).toBeVisible();
  await row.getByRole("button", { name: "후기 삭제" }).click();
  await expect(row.getByRole("button", { name: "후기 쓰기" })).toBeVisible();
  await page.getByRole("button", { name: "일정 찾기" }).click();
  await expect(page.getByText(/지난번 산책을 좋아해/)).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
