import { expect, test, type Page } from "@playwright/test";
import { translate } from "../../src/components/traveler/labels";

test("a private review reorders the next trip through the Worker and D1", async ({
  page,
  browser,
  baseURL,
}) => {
  const t = (key: Parameters<typeof translate>[1]) => translate("ko", key);
  const late = t("example").replace("22:15", "22:50");
  async function search(target: Page, text: string) {
    await target.getByRole("button", { name: t("recommendedCourse") }).click();
    await target.getByRole("button", { name: t("sample") }).click();
    await target.getByLabel(t("request"), { exact: true }).fill(text);
    const created = target.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/plans" &&
        response.request().method() === "POST",
    );
    await target
      .getByRole("button", { name: t("submit"), exact: true })
      .click();
    expect((await created).status()).toBe(200);
  }
  const firstCard = (target: Page) =>
    target
      .getByRole("article")
      .filter({ has: target.getByRole("button", { name: t("choose") }) })
      .first();
  await page.goto("/");
  await search(page, t("example"));
  await firstCard(page)
    .getByRole("button", { name: t("choose") })
    .click();
  const row = page
    .getByRole("listitem")
    .filter({ hasText: t("stroll") })
    .first();
  await row.getByRole("button", { name: "방문 완료" }).click();
  await row.getByLabel("별점").selectOption("5");
  await row.getByLabel("이유").selectOption("stroll");
  await row.getByLabel("한 줄 후기").fill("A quiet evening walk.");
  await row.getByRole("button", { name: "후기 저장" }).click();
  await expect(
    row.getByText("A quiet evening walk.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    row.getByText("A quiet evening walk.", { exact: true }),
  ).toBeVisible();

  await search(page, late);
  await expect(firstCard(page).getByRole("heading")).toHaveText("시연 식당 B");
  await expect(firstCard(page).getByText(/지난번 산책을 좋아해/)).toBeVisible();
  await page.getByRole("switch", { name: "후기 기반 알고리즘" }).uncheck();
  await search(page, late);
  await expect(firstCard(page).getByRole("heading")).toHaveText("시연 식당 A");

  const stranger = await browser.newContext({ baseURL });
  try {
    const other = await stranger.newPage();
    await other.goto("/");
    await search(other, late);
    await expect(firstCard(other).getByRole("heading")).toHaveText(
      "시연 식당 A",
    );
    await expect(
      firstCard(other).getByText(/지난번 산책을 좋아해/),
    ).toHaveCount(0);
  } finally {
    await stranger.close();
  }

  await page.getByRole("switch", { name: "후기 기반 알고리즘" }).check();
  await search(page, "22시 이후 성수 출발, 식사 2만원, 다음날 00:15까지 잠실");
  await expect(firstCard(page).getByRole("heading")).toHaveText("시연 식당 A");

  await page.getByText("지난 방문 일정", { exact: true }).click();
  const past = page
    .locator("details[open]")
    .getByRole("listitem")
    .filter({ hasText: "A quiet evening walk." });
  await past.getByRole("button", { name: "후기 수정" }).click();
  const editor = page
    .locator("details[open]")
    .getByRole("listitem")
    .filter({ has: page.getByLabel("한 줄 후기") });
  await editor.getByLabel("한 줄 후기").fill("Would visit again.");
  await editor.getByRole("button", { name: "후기 저장" }).click();
  const edited = page
    .locator("details[open]")
    .getByRole("listitem")
    .filter({ hasText: "Would visit again." });
  await edited.getByRole("button", { name: "후기 삭제" }).click();
  await expect(
    page.getByText("Would visit again.", { exact: true }),
  ).toHaveCount(0);
  await search(page, late);
  await expect(firstCard(page).getByRole("heading")).toHaveText("시연 식당 A");
});
