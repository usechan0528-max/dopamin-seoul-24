import { expect, it } from "vitest";
import { fixture } from "../../data/seoul/fixtures/boundary";
import { loadSnapshot, normalizeSnapshot, openingWindow } from "./seoul-data";

it("rejects missing sources and dangling links", () => {
  const copy = structuredClone(fixture);
  copy.sources[0].reference = "";
  expect(() => normalizeSnapshot(copy)).toThrow();
  copy.sources = fixture.sources;
  copy.legs[0].to = "missing";
  expect(() => normalizeSnapshot(copy)).toThrow();
});
it("preserves opposite platforms and dated offline evidence", async () => {
  const snapshot = await loadSnapshot(fixture.id, async () => {
    throw Error("offline");
  });
  expect(snapshot.asOf).toBe(fixture.asOf);
  expect(
    snapshot.places
      .filter((p) => p.name === "시연 정류소")
      .map((p) => p.direction),
  ).toEqual(["잠실", "성수"]);
});
it("resolves an overnight window into the next Seoul date", () => {
  const [, end] = openingWindow("2026-11-27", {
    opens: "19:00",
    closes: "01:30",
  });
  expect(new Date(end).toISOString()).toBe("2026-11-27T16:30:00.000Z");
});

it("keeps published Seoul area identifiers separate from synthetic routes", async () => {
  const published = await loadSnapshot("seoul-areas-2025-09-12");
  expect(published.kind).toBe("published");
  expect(published.places).toHaveLength(6);
  expect(published.places).toContainEqual(
    expect.objectContaining({ id: "POI068", name: "성수카페거리" }),
  );
  expect(published.sources[0].reference).toMatch(
    /^https:\/\/data.seoul.go.kr\//,
  );
  expect(published.routes).toEqual([]);
  await expect(loadSnapshot("unknown")).rejects.toThrow();
  await expect(
    loadSnapshot(fixture.id, async () => published),
  ).rejects.toThrow();
});

it("preserves the field evidence for an entrance photo and rejects a non-web URL", () => {
  const copy = structuredClone(fixture);
  const meal = copy.places.find((p) => p.kind === "meal")!;
  meal.entrancePhoto = {
    value: "https://example.test/fixture-photo.jpg",
    status: "confirmed",
    sourceId: meal.sourceId,
  };
  expect(
    normalizeSnapshot(copy).places.find((p) => p.id === meal.id)?.entrancePhoto,
  ).toEqual(meal.entrancePhoto);
  meal.entrancePhoto.value = "file:///private";
  expect(() => normalizeSnapshot(copy)).toThrow();
});
