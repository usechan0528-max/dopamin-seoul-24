import { expect as baseExpect, test } from "@playwright/test";
import {
  publishMeal,
  seedMeal,
  selectCandidate,
  startSession,
} from "./worker-room-fixture";
const expect = baseExpect.configure({ timeout: 15_000 });
test("opens the companion listing and offers a way back to the personal schedule", async ({
  page,
}) => {
  await page.goto("/rooms");
  await expect(page.getByRole("heading", { name: "식사 동행" })).toBeVisible();
  await expect(page.getByRole("link", { name: "내 일정으로" })).toHaveAttribute(
    "href",
    "/",
  );
});

test("publishes only dinner, approves a second traveler and restores chat after disconnect", async ({
  browser,
  baseURL,
}) => {
  test.slow();
  const contexts = await Promise.all([
    browser.newContext({ baseURL, viewport: { width: 390, height: 844 } }),
    browser.newContext({ baseURL, viewport: { width: 820, height: 1180 } }),
    browser.newContext({ baseURL }),
  ]);
  try {
    await Promise.all(contexts.map(startSession));
    const [a, b, outsider] = await Promise.all(
      contexts.map((c) => c.newPage()),
    );
    const { planId, version, candidates, meal } = await seedMeal(contexts[0]);
    await a.goto(
      "/rooms?planId=" + planId + "&segmentId=" + encodeURIComponent(meal.id),
    );
    const [published] = await Promise.all([
      a.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/listings" &&
          r.request().method() === "POST",
      ),
      a.getByRole("button", { name: "식사 동행 모집하기" }).click(),
    ]);
    expect(published.status()).toBe(200);
    const listingId = (await published.json()).id;
    await b.goto("/rooms");
    const card = (page: typeof a) =>
      page.locator('[data-listing-id="' + listingId + '"]');
    await card(b).getByRole("button", { name: "동행 신청" }).click();
    await card(a).getByRole("button", { name: "신청자 1 승인" }).click();
    await Promise.all([
      card(a).getByRole("link", { name: "동행 방 열기" }).click(),
      card(b).getByRole("link", { name: "동행 방 열기" }).click(),
    ]);
    await expect(a.getByText("실시간 연결됨", { exact: true })).toBeVisible();
    await expect(b.getByText("실시간 연결됨", { exact: true })).toBeVisible();
    const subscriptions: string[] = [];
    outsider.on("websocket", (socket) => {
      if (new URL(socket.url()).pathname.endsWith("/socket"))
        subscriptions.push(socket.url());
    });
    await outsider.goto("/rooms");
    await expect(outsider.getByRole("heading", { name: "식사 동행" })).toBeVisible();
    const publicListings = await (await contexts[2].request.get("/api/listings")).json();
    expect(JSON.stringify(publicListings)).not.toContain(listingId);
    await outsider.goto(a.url());
    await expect(outsider.getByText("대화가 종료됐어요.")).toBeVisible();
    expect(subscriptions).toHaveLength(0);
    await contexts[1].setOffline(true);
    await a.getByLabel("메시지", { exact: true }).fill("입구에서 만나요");
    await a.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(a.getByText("입구에서 만나요", { exact: true })).toHaveCount(
      1,
    );
    await contexts[1].setOffline(false);
    await expect(b.getByText("입구에서 만나요", { exact: true })).toHaveCount(
      1,
    );
    const changed = await selectCandidate(
      contexts[0],
      planId,
      version,
      candidates[1].id,
    );
    const otherMeal = changed.selected.segments.find((s) => s.kind === "meal")!;
    expect(otherMeal.to).not.toBe(meal.to);
    const [restored] = await Promise.all([
      b.waitForResponse(
        (r) => r.url().includes("/messages?after=0") && r.status() === 200,
      ),
      b.reload(),
    ]);
    const snapshot = await restored.json();
    expect(snapshot.room.shared_segment).toEqual({
      snapshotId: candidates[0].snapshotId,
      id: meal.id,
      kind: "meal",
      placeId: meal.to,
      startAt: meal.startAt,
      endAt: meal.endAt,
      costWon: meal.costWon,
    });
    expect(JSON.stringify(snapshot)).not.toContain(otherMeal.to);
    await expect(b.getByText("입구에서 만나요", { exact: true })).toHaveCount(
      1,
    );

    for (const [device, page] of [
      ["phone", a],
      ["tablet", b],
    ] as const) {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: test.info().outputPath(device + "-room.png"),
        fullPage: true,
      });
    }
    await b.getByText("나가기 · 차단 · 신고", { exact: true }).click();
    await b.getByLabel("신고 사유").fill("시연 신고");
    const [report] = await Promise.all([
      b.waitForResponse(
        (response) =>
          response.url().endsWith("/report") &&
          response.request().method() === "POST",
      ),
      b.getByRole("button", { name: "신고 접수" }).click(),
    ]);
    expect(report.status()).toBe(200);
    await expect(b.getByText("신고를 접수했어요.")).toBeVisible();
    await b.getByRole("button", { name: "방 나가기" }).click();
    await expect(a.getByText("대화가 종료됐어요.")).toBeVisible();
    const expiring = await publishMeal(contexts[0], planId, otherMeal.id, 2000);
    await a.goto("/rooms");
    const closing = a.locator('[data-listing-id="' + expiring + '"]');
    await expect(closing.getByText("모집 마감", { exact: true })).toBeVisible();
    await closing.getByRole("link", { name: "혼자 일정 계속하기" }).click();
    await expect(a).toHaveURL(baseURL + "/");
    const own = await contexts[0].request.get("/api/plans/" + planId);
    expect(own.status()).toBe(200);
    expect((await own.json()).selected).toEqual(changed.selected);
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
