import { expect, test } from "@playwright/test";

test("Saturday night request joins venue, entrance and dated transit evidence on one course", async ({ page }) => {
  await page.goto("/");
  await page.locator("#trip-date").fill("2026-11-28");
  await page.locator("#trip-text").fill("22:15 성수에서 식사하고 산책한 뒤 00:15까지 잠실에 도착하고 싶어요. 예산은 20000원입니다.");
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === "/api/plans" && r.request().method() === "POST");
  await page.getByRole("button", { name: "일정 찾기" }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  const plan = await response.json();
  expect(plan.result).toMatchObject({ publishedCourseId: "seongsu-jamsil-2026-11-28", conflicts: ["missing-evidence"], candidates: [] });
  expect(plan.result.courseEvidence).toMatchObject({
    lastOrder: "23:30", exitBy: "00:00",
    transit: { serviceDate: "2026-11-28", status: "connection", connection: { first: { train: "2416" }, onward: { train: "2436" } }, trip: null },
  });
  const course = page.getByTestId("seongsu-jamsil");
  await expect(course).toContainText("퇴점");
  const entrances = course.locator("section").filter({ hasText: "뚝섬역 8번 출구" });
  await expect(entrances).toContainText("미측정");
  const transit = course.getByTestId("dated-transit");
  await expect(transit).toContainText("2026-11-28");
  await expect(transit).toContainText("23:53");
  await expect(transit).toContainText("23:40");
  await expect(transit).toContainText("탑승 미보장");
  await expect(transit).toContainText("23:30");
  await page.getByRole("button", { name: "이 일정 저장" }).click();
  await expect(page.getByRole("heading", { name: "내 일정", exact: true })).toBeVisible();
  await page.reload();
  await expect(transit).toBeVisible();
  await expect(transit).toContainText("2026-11-28");
  await expect(entrances).toContainText("승강장");
});
