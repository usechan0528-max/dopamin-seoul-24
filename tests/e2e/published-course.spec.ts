import { translate, type Locale } from "../../src/components/traveler/labels";
import { expect, test } from "@playwright/test";

test("opens the published Seongsu to Jamsil course with four distinct Kakao destinations", async ({ page }) => {
  await page.goto("/");
  await page.locator("#trip-text").fill("서울숲에서 산책");
  const date = await page.locator("#trip-date").inputValue();
  await page.getByRole("button", { name: "추천 코스", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const course = page.getByTestId("seongsu-jamsil");
  const map = course.getByRole("region", { name: "코스 지도" });
  await expect(map).toBeVisible();
  const stops = course.locator("ol > li");
  await expect(stops).toHaveCount(4);
  for (const [index, name] of ["능동미나리 성수점", "서울숲", "뚝섬역", "잠실역"].entries()) {
    await expect(stops.nth(index)).toContainText(name);
    await expect(stops.nth(index).getByRole("link").first()).toHaveAttribute("href", /^https:\/\/place\.map\.kakao\.com\/\d+$/);
  }
  await expect(course).toContainText("마지막 주문");
  await expect(course).toContainText("막차");
  await expect(course).toContainText("미확인");
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(stops.last()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.keyboard.press("Escape");
  await page.locator("#display-language").selectOption("en");
  await page.getByRole("button", { name: "Recommended route" }).click();
  await expect(course).toContainText("Total cost is unconfirmed");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#trip-text")).toHaveValue("서울숲에서 산책");
  await expect(page.locator("#trip-date")).toHaveValue(date);
});

test("a typed trip request returns the published course without demo times", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "추천 코스", exact: true }).click();
  await page.getByRole("button", { name: "예시", exact: false }).first().click();
  const input = page.locator("#trip-text");
  const sample = await input.inputValue();
  await page.getByRole("button", { name: "실제 장소로 검색" }).click();
  await input.fill("");
  await input.fill(sample);
  const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/plans" && r.request().method() === "POST");
  await page.getByRole("button", { name: "일정 찾기" }).click();
  const data = await (await response).json();
  expect(data.result.publishedCourseId).toBe("seongsu-jamsil-2026-11-28");
  expect(data.result.candidates).toEqual([]);
  const links = page.getByTestId("seongsu-jamsil").locator('ol a[href^="https://place.map.kakao.com/"]');
  await expect(links.first()).toBeVisible();
  expect(await links.evaluateAll((items) => items.map((a) => a.getAttribute("href")?.split("/").pop())))
    .toEqual(["134670855", "11331488", "21160627", "21160809"]);
});

test("published places, addresses and directions follow the display language", async ({ page }) => {
  await page.goto("/");
  const course = page.getByTestId("seongsu-jamsil");

  for (const locale of ["en", "ja", "zh-CN", "zh-TW"]) {
    await page.locator("#display-language").selectOption(locale);
    await page.getByRole("button", {name: translate(locale as Locale, "recommendedCourse")}).click();
    await expect(course).toContainText("42");
    await expect(course).not.toHaveText(/[가-힣]/, { useInnerText: true });
    await page.keyboard.press("Escape");
  }
});
