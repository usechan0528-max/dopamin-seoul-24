import type { Candidate, PlanRequest, PlanResult } from "./itinerary";
import type { InterpretedPlan } from "./language";

export interface PlanState {
  snapshotId: string;
  request: PlanRequest;
  input: InterpretedPlan;
  result: PlanResult;
  selected: Candidate | null;
}

export interface PrivatePlan extends PlanState {
  id: string;
  version: number;
}
