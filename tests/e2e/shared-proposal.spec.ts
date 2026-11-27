import { expect as baseExpect, test } from "@playwright/test";
import { publishMeal, seedMeal, startSession } from "./worker-room-fixture";

const expect = baseExpect.configure({ timeout: 20000 });
test("Japanese and Traditional Chinese travelers revise and confirm the same meal", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120000);
  const contexts = await Promise.all(
    ["ja", "zh-TW"].map((locale) =>
      browser.newContext({
        baseURL,
        locale,
        viewport: { width: 390, height: 844 },
      }),
    ),
  );
  try {
    await Promise.all(contexts.map(startSession));
    const { planId, meal } = await seedMeal(contexts[0]);
    const listing = await publishMeal(contexts[0], planId, meal.id, 60000);
    const application = await contexts[1].request.post(
      "/api/listings/" + listing + "/applications",
    );
    expect(application.status()).toBe(200);
    const approval = await contexts[0].request.post(
      "/api/applications/" + (await application.json()).id + "/approval",
    );
    expect(approval.status()).toBe(200);
    const room = (await approval.json()).roomId;
    const [a, b] = await Promise.all(contexts.map((c) => c.newPage()));
    for (const [page, lang] of [
      [a, "ja"],
      [b, "zh-TW"],
    ] as const) {
      await page.goto("/rooms/" + room);
      await page.getByRole("combobox").selectOption(lang);
      await page.getByRole("checkbox").click();
      await expect(page.getByRole("checkbox")).toBeChecked();
    }
    async function send(text: string) {
      await a.locator("form textarea").fill(text);
      await a.locator("form button").click();
    }
    await send("20:40以降");
    const pa = a.getByTestId("proposal"),
      pb = b.getByTestId("proposal");
    await expect(pa).toHaveAttribute("data-version", "1");
    await pa.getByRole("button", { name: /承諾$/ }).click();
    await expect(pb).toContainText("1/2");
    await send("21:00以降");
    await expect(pa).toHaveAttribute("data-version", "2");
    const staleVote = await contexts[1].request.post("/api/rooms/" + room + "/proposals/1/acceptances");
    expect(staleVote.status()).toBe(409);
    expect((await staleVote.json()).proposal.version).toBe(2);
    await b.reload();
    await b.getByRole("combobox").selectOption("zh-TW");
    await expect(pb.getByRole("heading")).toContainText("用餐提案");
    await expect(pb).toHaveAttribute("data-version", "2");
    await expect(b.getByTestId("agreement")).toHaveCount(0);
    await Promise.all([
      pa.getByRole("button", { name: /承諾$/ }).click(),
      pb.getByRole("button", { name: /接受$/ }).click(),
    ]);
    const aa = a.getByTestId("agreement"),
      ba = b.getByTestId("agreement");
    await expect(aa).toContainText("確定した約束");
    await expect(ba).toContainText("已確認的約定");
    expect(await aa.getAttribute("data-id")).toBe(
      await ba.getAttribute("data-id"),
    );
    await expect(aa).toContainText("デモ食堂 A");
    await expect(ba).toContainText("示範餐廳 A");
    for (const card of [aa, ba]) {
      await expect(card.locator("time")).toHaveAttribute(
        "datetime",
        "2026-11-27T21:00:00+09:00",
      );
    }
    await send("21:20以降");
    await expect(pa).toHaveAttribute("data-version", "3");
    await pa.getByRole("button", { name: /承諾$/ }).click();
    await expect(pb).toContainText("1/2");
    await expect(ba.locator("time")).toHaveAttribute(
      "datetime",
      "2026-11-27T21:00:00+09:00",
    );
    await b.setViewportSize({ width: 320, height: 740 });
    expect(
      await b.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    await pb.screenshot({
      path: test.info().outputPath("pending-proposal.png"),
    });
    await pb.getByRole("button", { name: "拒絕", exact: true }).click();
    await expect(pa).toContainText("辞退済み");
    await expect(aa.locator("time")).toHaveAttribute(
      "datetime",
      "2026-11-27T21:00:00+09:00",
    );
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
  }
});
