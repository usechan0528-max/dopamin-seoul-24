import type { Candidate, PlanRequest, PlanResult } from "./itinerary";
import type { InterpretedPlan } from "./language";

export interface PlanState {
  snapshotId: string;
  request: PlanRequest;
  input: InterpretedPlan;
  result: PlanResult;
  selected: Candidate | null;
}

export interface SavedCourseState {
  snapshotId: string;
  courseDate: string;
  meal: {
    id: string;
    kind: "meal";
    to: string;
    startAt: string;
    endAt: string;
    costWon: null;
  };
}

export type SavedCourse = SavedCourseState & { id: string; version: number };

export interface PrivatePlan extends PlanState {
  id: string;
  version: number;
}
