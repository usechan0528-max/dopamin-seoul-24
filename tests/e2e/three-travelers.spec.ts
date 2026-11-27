import { expect, test, type Page } from "@playwright/test";
import { seedMeal, startSession } from "./worker-room-fixture";

test("two travelers exchange dinner plans while a third keeps a solo itinerary", async ({ browser, baseURL }, testInfo) => {
  test.slow();
  const contexts = await Promise.all([390, 820, 412].map(width =>
    browser.newContext({ baseURL, viewport: { width, height: 900 } })
  ));
  try {
    await Promise.all(contexts.map(startSession));
    const [host, guest, solo] = await Promise.all(contexts.map(context => context.newPage()));
    const soloCompanionRequests: string[] = [];
    solo.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (request.method() === "POST" && /^\/api\/(listings|rooms)(\/|$)/.test(path))
        soloCompanionRequests.push(path);
    });

    async function takeSoloTrip() {
      await solo.goto("/");
      for (const name of ["추천 코스", "예시로 채우기", "일정 찾기"])
        await solo.getByRole("button", { name, exact: true }).click();
      const choices = solo.getByRole("button", { name: "이 일정 저장" });
      await expect(choices).toHaveCount(2);
      await choices.first().click();
      await expect(solo.getByRole("heading", { name: "내 일정", exact: true })).toBeVisible();
      await solo.reload();
      await expect(solo.getByRole("heading", { name: "시연 식당 A" })).toBeVisible();
    }

    async function shareDinner() {
      const { planId, meal } = await seedMeal(contexts[0]);
      await host.goto("/rooms?" + new URLSearchParams({ planId, segmentId: meal.id }));
      const [published] = await Promise.all([
        host.waitForResponse(r => new URL(r.url()).pathname === "/api/listings" && r.request().method() === "POST"),
        host.getByRole("button", { name: "식사 동행 모집하기" }).click(),
      ]);
      expect(published.ok()).toBe(true);
      const listing = (await published.json()).id;
      const card = (page: Page) => page.locator('[data-listing-id="' + listing + '"]');
      await guest.goto("/rooms");
      await card(guest).getByRole("button", { name: "동행 신청" }).click();
      await card(host).getByRole("button", { name: "신청자 1 승인" }).click();
      await Promise.all([host, guest].map(page => card(page).getByRole("link", { name: "동행 방 열기" }).click()));
      await Promise.all([host, guest].map(page => expect(page.getByText("실시간 연결됨", { exact: true })).toBeVisible()));
      const dialogue = [
        [host, guest, "공연 끝났어요. 식당 입구에서 만날까요?"],
        [guest, host, "좋아요, 식당 입구에서 만나요. 저는 식사 후 따로 귀가할게요."],
      ] as const;
      for (const [sender, recipient, message] of dialogue) {
        await sender.getByLabel("메시지", { exact: true }).fill(message);
        await sender.getByRole("button", { name: "보내기", exact: true }).click();
        await expect(recipient.getByText(message, { exact: true })).toBeVisible({ timeout: 15000 });
      }
      for (const page of [host, guest]) {
        await page.reload();
        for (const [, , message] of dialogue)
          await expect(page.getByText(message, { exact: true })).toHaveCount(1);
      }
    }

    await Promise.all([takeSoloTrip(), shareDinner()]);
    await expect(solo.getByRole("heading", { name: "내 일정", exact: true })).toBeVisible();
    expect(soloCompanionRequests).toEqual([]);
    for (const [name, page] of [["host", host], ["guest", guest], ["solo", solo]] as const)
      await page.screenshot({ path: testInfo.outputPath(name + ".png"), fullPage: true });
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
