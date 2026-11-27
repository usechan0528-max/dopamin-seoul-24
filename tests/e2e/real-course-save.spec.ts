import { expect, test } from "@playwright/test";

test("save a dated real course and recruit for its meal", async ({ page }) => {
  await page.goto("/");
  const day = await page.locator("#trip-date").inputValue();
  await page.getByRole("button", { name: "추천 코스", exact: true }).click();
  await page.getByLabel("식사 시작 시각").fill("19:15");
  await page.getByRole("button", { name: "이 일정 저장" }).click();
  await expect(page.getByRole("heading", { name: "내 일정", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(day + " · 19:15", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "이 식사에 동행 모집" }).click();
  const saved = page.waitForResponse(r => r.url().endsWith("/api/listings") && r.request().method() === "POST");
  await page.getByRole("button", { name: "식사 동행 모집하기" }).click();
  const card = page.locator('[data-listing-id="' + (await (await saved).json()).id + '"]');
  await expect(card).toContainText("능동미나리 성수점");
  await expect(card).toContainText("19:15");
  await expect(card).toContainText("비용 미확인");
});
