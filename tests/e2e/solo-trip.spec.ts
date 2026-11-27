import { expect, test } from "@playwright/test";

const locales = [
  ["ko", "오늘 저녁 새로운 곳으로 떠나볼까요?", "하고 싶은 일"],
  ["en", "Shall we try somewhere new tonight?", "Trip request"],
  ["ja", "今夜は新しい場所へ出かけませんか？", "旅程のリクエスト"],
  ["zh-CN", "今晚要不要去个新地方？", "行程需求"],
  ["zh-TW", "今晚要不要去個新地方？", "行程需求"],
] as const;

for (const [locale, title, label] of locales) {
  test(`traveler can edit a request at mobile width in ${locale}`, async ({
    page,
  }) => {
    await page.goto("/");
    await page.locator("select#display-language").selectOption(locale);
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await page
      .getByLabel(label, { exact: true })
      .fill("22:00 성수 → 잠실 00:30");
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(/잠실/);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

test("microphone denial preserves the editable request", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Denied", "NotAllowedError");
    };
  });
  await page.goto("/");
  await page
    .getByLabel("하고 싶은 일", { exact: true })
    .fill("성수에서 저녁 식사");
  await page.getByRole("button", { name: "말로 입력하기" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "텍스트",
  );
  await expect(page.getByLabel("하고 싶은 일", { exact: true })).toHaveValue(
    "성수에서 저녁 식사",
  );
  await expect(page.getByRole("button", { name: "일정 찾기" })).toBeEnabled();
});
import { type Locale, translate } from "../../src/components/traveler/labels";

test.describe("private plan API", () => {
  for (const [language] of locales) {
    test(`save and restore a trip in ${language}`, async ({ page }) => {
      const t = (key: Parameters<typeof translate>[1]) =>
        translate(language as Locale, key);
      await page.goto("/");
      await page.locator("select#display-language").selectOption(language);
      await page.getByRole("button", { name: t("recommendedCourse") }).click();
      await page.getByRole("button", { name: t("sample") }).click();
      await page.getByRole("button", { name: t("submit") }).click();
      const choices = page.getByRole("button", { name: t("choose") });
      await expect(choices).toHaveCount(2);
      await choices.first().click();
      await expect(
        page.getByRole("heading", { name: t("saved") }),
      ).toBeVisible();
      if (language === "ko") {
        await page.getByRole("button", { name: t("revise") }).click();
        const revised = page.locator("section").filter({
          has: page.getByRole("heading", { name: t("after"), exact: true }),
        });
        await expect(
          revised.locator("li").filter({ hasText: t("stroll") }),
        ).toContainText("5 분");
        await expect(
          revised.getByRole("heading", { name: "시연 식당 A" }),
        ).toBeVisible();
        await revised
          .getByRole("button", { name: t("choose") })
          .first()
          .click();
        await expect(revised).toHaveCount(0);
      }
      const id = await page.evaluate(() => localStorage.getItem("nightmate.activePlan"));
      const before = await (await page.request.get("/api/plans/" + id)).json();
      const restoring = page.waitForResponse(r => r.url().endsWith("/api/plans/" + id));
      await page.reload();
      const after = await (await restoring).json();
      expect(after.version).toBe(before.version);
      expect(after.selected).toEqual(before.selected);
      if (language === "ko") expect(after.selected.latestDepartureAt).toMatch(/T23:25:/);
      await expect(
        page.getByRole("heading", { name: t("saved") }),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: t("join") })).toHaveAttribute(
        "href",
        /planId=.*segmentId=/,
      );
      if (language === "ko")
        await expect(
          page.locator("li").filter({ hasText: t("stroll") }),
        ).toContainText("5 분");
    });
  }

  test("retry after an insufficient budget and a clarification", async ({
    page,
  }) => {
    await page.goto("/");
    const text = page.getByLabel("하고 싶은 일", { exact: true });
    await page.getByRole("button", { name: "추천 코스" }).click();
    await page.getByRole("button", { name: "예시로 채우기" }).click();
    const example = await text.inputValue();
    await text.fill(example.replace("20000", "500"));
    await page.getByRole("button", { name: "일정 찾기" }).click();
    await expect(
      page.getByRole("heading", { name: "조건에 맞는 일정이 없습니다" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "요청 수정" }).click();
    await expect(text).toBeFocused();
    await text.fill(example.replace("00:15", ""));
    await page.getByRole("button", { name: "일정 찾기" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "확인 질문" }),
    ).toBeVisible();
    await expect(text).toBeFocused();
    await expect(text).toHaveValue(example.replace("00:15", ""));
    await text.fill(example);
    await page.getByRole("button", { name: "일정 찾기" }).click();
    await expect(
      page.getByRole("button", { name: "이 일정 저장" }),
    ).toHaveCount(2);
  });
});

test("recording yields editable text before submission", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["microphone"]);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const oscillator = audio.createOscillator();
      const destination = audio.createMediaStreamDestination();
      oscillator.connect(destination);
      oscillator.start();
      return destination.stream;
    };
  });
  let submitted = false;
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/plans")
      submitted = true;
  });
  await page.route("**/api/transcribe", async (route) => {
    const cookie = await route.request().headerValue("cookie");
    expect(cookie?.includes("nm_session=")).toBe(true);
    expect(route.request().headers()["content-type"]).toMatch(/multipart/);
    await route.fulfill({ json: { text: "성수에서 식사" } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "말로 입력하기" }).click();
  await page.getByRole("button", { name: "녹음 마치기" }).click();
  const input = page.getByLabel("하고 싶은 일", { exact: true });
  await expect(input).toHaveValue("성수에서 식사");
  await input.fill("성수에서 식사하고 산책");
  expect(submitted).toBe(false);
});

test("an expired saved reference clears without offering a dead retry", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "nightmate.activePlan",
      "00000000-0000-4000-8000-000000000000",
    ),
  );
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "새 일정을 요청",
  );
  await expect(page.getByRole("button", { name: "다시 시도" })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("nightmate.activePlan"))).toBeNull();
});

test("a stale selection restores the latest version with an explanation", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "추천 코스" }).click();
  await page.getByRole("button", { name: "예시로 채우기" }).click();
  const created = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/plans") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "일정 찾기" }).click();
  const response = await created;
  const plan = await response.json();
  const choices = page.getByRole("button", { name: "이 일정 저장" });
  await expect(choices).toHaveCount(2);
  const otherSelection = await page.request.post(
    "/api/plans/" + plan.id + "/selections",
    {
      data: {
        requestId: crypto.randomUUID(),
        baseVersion: plan.version,
        candidateId: plan.result.candidates[1].id,
      },
    },
  );
  expect(otherSelection.ok()).toBe(true);
  await choices.first().click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "최신 버전",
  );
  await expect(
    page.getByRole("heading", { name: "시연 식당 B" }),
  ).toBeVisible();
});

test("saved recommendations follow the display language without a new search", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "추천 코스" }).click();
  await page.getByRole("button", { name: "예시로 채우기" }).click();
  await page.getByRole("button", { name: "일정 찾기" }).click();
  await page.getByRole("button", { name: "이 일정 저장" }).first().click();
  const card = page.locator("article").first();
  await card.locator("summary").click();
  for (const [language, name] of [["en", "Demo restaurant A"], ["ja", "デモ食堂 A"], ["zh-CN", "演示餐厅 A"], ["zh-TW", "示範餐廳 A"]]) {
    await page.locator("#display-language").selectOption(language);
    await expect(card.getByRole("heading")).toHaveText(name);
    await expect(card).not.toHaveText(/[가-힣]/, { useInnerText: true });
  }
});
