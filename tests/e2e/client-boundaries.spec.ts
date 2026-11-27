import { expect, test } from "@playwright/test";

test("TC-SES-17: two tabs share the first anonymous cookie exchange", async ({ context }) => {
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  const ids: string[] = [];
  let issued = 0;
  await context.route("**/api/session", async route => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    ids.push((await response.json()).id);
    if (response.headers()["set-cookie"]) issued++;
    await route.fulfill({ response });
  });
  await Promise.all(pages.map(page => page.goto("/rooms")));
  await expect.poll(() => ids.length).toBe(2);
  expect(issued).toBe(1);
  expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(ids[1]).toBe(ids[0]);
});

test("TC-UI-01/03: unselected candidates and their evidence survive reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "추천 코스" }).click();
  await page.getByRole("button", { name: "예시로 채우기" }).click();
  const creation = page.waitForResponse(r => r.url().endsWith("/api/plans") && r.request().method() === "POST");
  await page.getByRole("button", { name: "일정 찾기" }).click();
  const { id } = await (await creation).json();
  await expect(page.getByRole("button", { name: "이 일정 저장" })).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem("nightmate.activePlan"))).toBe(id);
  const restore = page.waitForResponse(r => r.url().endsWith("/api/plans/" + id));
  await page.reload();
  expect((await restore).status()).toBe(200);
  await expect(page.getByRole("button", { name: "이 일정 저장" })).toHaveCount(2);
  const cards = page.locator("article").filter({ has: page.getByRole("button", { name: "이 일정 저장" }) });
  for (const [i, place, cost, walk] of [[0, "시연 식당 A", "13,550", "35"], [1, "시연 식당 B", "11,050", "49"]] as const) {
    const card = cards.nth(i);
    await expect(card.getByRole("heading")).toContainText(place);
    for (const metric of [cost, walk, "00:02", "13"]) await expect(card.locator("dl")).toContainText(metric);
    await card.locator("summary").click();
    await expect(card.locator("details")).toContainText("2026");
  }
});

test("TC-UI-10: an unavailable microphone leaves the text path usable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "mediaDevices", { value: undefined }));
  await page.goto("/");
  const input = page.locator("#trip-text");
  await input.fill("성수에서 저녁 식사");
  await page.getByRole("button", { name: "말로 입력하기" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("텍스트");
  await expect(input).toHaveValue("성수에서 저녁 식사");
  await expect(page.getByRole("button", { name: "일정 찾기" })).toBeEnabled();
});

test("TC-UI-13/15/16/17 and RT-15: delayed responses and cursor synchronization", async ({ page }) => {
  const room = "00000000-0000-4000-8000-000000000001";
  const path = "**/api/rooms/" + room + "/";
  const time = "2026-11-27T21:00:00+09:00";
  const card = { placeId: "meal", placeName: "시연 식당 A", time, previousTime: time, endAt: time, costWon: 12000 };
  const proposal = { card, version: 1, accepted: false, rejected: false, votes: 0 };
  const state = { proposal, agreement: null, pending: false, enabled: true, both: true };
  let available = 1, closed = false, posts = 0, reads = 0;
  await page.route(path + "socket", r => r.fulfill({status: 503, json: {}}));
  await page.route(path + "messages?*", r => {
    const cursor = Number(new URL(r.request().url()).searchParams.get("after"));
    const message = { id: String(available), seq: available, sender_id: "friend", language: "ko", original: "대화 " + available, translations: {} };
    return r.fulfill({status: closed ? 403 : 200, json: { userId: "me", room: {shared_segment: {placeId: "meal", startAt: time, endAt: time, costWon: 12000}}, messages: cursor < available ? [message] : [] }});
  });
  let releaseRead!: () => void;
  const holdRead = new Promise<void>(resolve => { releaseRead = resolve; });
  await page.route(path + "assistance", async r => {
    reads++;
    if (reads === 2) await holdRead;
    await r.fulfill({json: {...state, pending: reads === 1, proposal: reads === 1 ? null : proposal}});
  });
  await page.route(path + "proposals", r => r.fulfill({json:state}));
  await page.route(path + "proposals/1/acceptances", r => r.fulfill({json:{...state, proposal:{...proposal, accepted:true, votes:1}}}));
  let releaseSend!: () => void;
  const holdSend = new Promise<void>(resolve => { releaseSend = resolve; });
  await page.route(path + "messages", async r => {
    posts++;
    await holdSend;
    await r.fulfill({json:{}});
  });
  await page.clock.install();
  await page.goto("/rooms/" + room);
  const panel = page.getByTestId("proposal");
  await expect(panel).toBeVisible();
  await page.clock.fastForward(2500);
  await expect.poll(() => reads).toBe(2);
  await panel.getByRole("button", { name: /수락$/ }).click();
  await expect(panel).toContainText("1/2");
  const returned = page.waitForResponse(r => r.url().endsWith("/assistance"));
  releaseRead();
  await returned;
  await expect(panel).toContainText("1/2");
  await page.getByLabel("메시지", {exact:true}).fill("한 번");
  const send = page.getByRole("button", {name:"보내기"});
  await send.dblclick();
  await expect.poll(() => posts).toBe(1);
  await expect(send).toBeDisabled();
  releaseSend();
  await expect(page.getByLabel("메시지", {exact:true})).toHaveValue("");
  expect(posts).toBe(1);
  available = 2;
  await page.clock.fastForward(5000);
  await expect(page.getByText("대화 2", {exact:true})).toBeVisible();
  available = 3;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("대화 3", {exact:true})).toBeVisible();
  closed = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("대화가 종료됐어요.")).toBeVisible();
  await expect(page.locator(".messages li")).toHaveCount(0);
});
