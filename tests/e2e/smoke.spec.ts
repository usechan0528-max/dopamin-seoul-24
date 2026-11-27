import { expect, test } from "@playwright/test";

test("mobile home opens", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("서울 나이트메이트");
  await expect(page.getByRole("heading", { name: "오늘 저녁 새로운 곳으로 떠나볼까요?" })).toBeVisible();
});
