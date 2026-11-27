import { describe, expect, it } from "vitest";
import { displayQuestion } from "../../src/lib/clarification";
import { placeName } from "../../src/lib/place-name";
import { seongsuJamsil } from "../../data/seoul/published/seongsu-jamsil";
import { fixture } from "../../data/seoul/fixtures/boundary";
import { publishedAreas } from "../../data/seoul/published/areas";

describe("localized travel content", () => {
  it("has a display name for every snapshot place in every supported language", () => {
    const coursePlaces = seongsuJamsil.stops.map((stop) => ({ id: stop.placeId, name: stop.name }));
    for (const place of [...fixture.places, ...publishedAreas.places, ...coursePlaces]) {
      expect(placeName("ko", place.id, place.name)).toBe(place.name);
      for (const locale of ["en", "ja", "zh-CN", "zh-TW"] as const) {
        const name = placeName(locale, place.id, place.name);
        expect(name).not.toMatch(/[가-힣]/);
        expect(name).not.toBe(place.id);
      }
    }
  });

  it("preserves the specific clarification when switching languages", () => {
    const question = "Which exit of Seongsu Station?";
    expect(displayQuestion(question, "en", "ja", { ja: "聖水駅のどの出口ですか？" }))
      .toBe("聖水駅のどの出口ですか？");
    expect(displayQuestion(question, "en", "ja")).toBe(question);
  });
});
