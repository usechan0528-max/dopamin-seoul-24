import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NightEntrances } from "@/components/traveler/night-entrances";
import type { Locale } from "@/components/traveler/labels";
import { PublishedCourse } from "@/components/traveler/published-course";

describe("Seongsu night entrance evidence", () => {
  const render = (locale: Locale) =>
    renderToStaticMarkup(createElement(NightEntrances, { locale }));

  it("includes the dated walking evidence in the published course", () => {
    const course = renderToStaticMarkup(createElement(PublishedCourse, { locale: "ko" }));
    expect(course).toContain(render("ko"));
    expect(render("ko")).toContain('<time dateTime="2026-11-28">2026-11-28</time>');
  });

  it("distinguishes the venue door, park gate and subway exit", () => {
    const html = render("ko");
    expect(html).toContain("<dt>능동미나리 성수점 입구</dt>");
    expect(html).toContain("<dt>서울숲 공원 문</dt>");
    expect(html).toContain("<dt>뚝섬역 8번 출구</dt>");
    expect(html).toContain("야간 출입문과 층은 미확인");
    expect(html).toContain("문 번호와 해당 문의 야간 개방 여부는 미확인");
  });

  it("attributes the one-way estimate and distinguishes both unmeasured return legs", () => {
    const html = render("ko");
    expect(html).toContain("8번 출구에서 서울숲까지 도보 약 10분");
    expect(html).toContain("공원 문에서 8번 출구까지의 야간 보행시간은 미측정");
    expect(html).toContain("공원 문에서 승강장까지의 시간도 미측정");
  });

  const wording = [
    ["ko", "약 10분", "미확인", "미측정"],
    ["en", "about 10 minutes", "unconfirmed", "unmeasured"],
    ["ja", "約10分", "未確認", "未計測"],
    ["zh-CN", "约需10分钟", "尚未确认", "尚未测量"],
    ["zh-TW", "約需10分鐘", "尚未確認", "尚未測量"],
  ] as const;

  it.each(wording)("keeps the estimate, uncertainty and sources in %s", (locale, estimate, unknown, unmeasured) => {
    const html = render(locale);
    const descriptions = [...html.matchAll(/<dd>(.*?)<\/dd>/g)].map((match) => match[1]);
    expect(descriptions[0]).toContain(unknown);
    expect(descriptions[1]).toContain(unknown);
    expect(descriptions[2]).toContain(estimate);
    expect(descriptions[3]).toContain(unmeasured);
    expect(descriptions[3]).not.toContain("10");
    expect(html).toContain('href="https://parks.seoul.go.kr/park/detailView.do?pIdx=5"');
    expect(html).toContain('href="https://place.map.kakao.com/134670855"');
  });
});
