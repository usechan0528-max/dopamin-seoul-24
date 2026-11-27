import { describe, expect, it } from "vitest";
import { courseSnapshot, seongsuJamsil } from "../../data/seoul/published/seongsu-jamsil";
import { fixture, request } from "../../data/seoul/fixtures/boundary";
import { plan } from "../../src/lib/itinerary-engine";

describe("published course matching", () => {
  it("returns a place recommendation without inventing times or a fare", () => {
    expect(plan(request, courseSnapshot)).toEqual({
      candidates: [],
      conflicts: ["missing-evidence"],
      publishedCourseId: seongsuJamsil.id,
      courseEvidence: {
        lastOrder: null, exitBy: null,
        transit: expect.objectContaining({ serviceDate: request.startAt.slice(0, 10), status: "unverified", trip: null }),
      },
    });
  });

  it("requires the published snapshot and the matching direction", () => {
    expect(plan(request, fixture).publishedCourseId).toBeUndefined();
    expect(plan({ ...request, destinationId: "seongsu" }, courseSnapshot).publishedCourseId).toBeUndefined();
    expect(plan({ ...request, startPlaceId: "jamsil" }, courseSnapshot).publishedCourseId).toBeUndefined();
  });

  it("preserves invalid input errors", () => {
    expect(plan({ ...request, budgetWon: -1 }, courseSnapshot)).toEqual({
      candidates: [], conflicts: ["invalid-request"],
    });
  });
});
