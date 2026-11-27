export interface PlanRequest {
  startPlaceId: string;
  destinationId: string;
  startAt: string;
  arriveBy: string;
  budgetWon: number;
  preferences?: string[];
  walkingPreference?: "less" | "more";
  requireToilet?: boolean;
}

export interface Segment {
  id: string;
  kind: "meal" | "stroll" | "toilet" | "walk" | "ride";
  from: string;
  to: string;
  startAt: string;
  endAt: string;
  minutes: number;
  costWon: number;
  sourceId: string;
}

export interface FeedbackSignals {
  stroll: boolean;
  shortWalk: boolean;
}

export interface Candidate {
  feedbackReason?: "stroll" | "long_walk";
  id: string;
  snapshotId: string;
  request: PlanRequest;
  segments: Segment[];
  totalCostWon: number;
  walkingMinutes: number;
  arrivalAt: string;
  slackMinutes: number;
  latestDepartureAt: string;
  lockedPlaceIds: string[];
  completedSegmentIds: string[];
}

export interface PlanChange {
  extendMealMinutes?: number;
  lockedPlaceIds?: string[];
  completedSegmentIds?: string[];
  requireToilet?: boolean;
  arriveBy?: string;
  budgetWon?: number;
}
export type Conflict =
  | "invalid-request"
  | "no-route"
  | "missing-evidence"
  | "budget"
  | "closed"
  | "last-order"
  | "boarding"
  | "deadline"
  | "locked"
  | "snapshot";
export interface PlanResult {
  publishedCourseId?: string;
  courseEvidence?: {
    lastOrder: string | null;
    exitBy: string | null;
    transit: ReturnType<typeof import("../services/jamsil-last-train").loadJamsilLastTrain>;
  };
  candidates: Candidate[];
  conflicts: Conflict[];
}
