export interface Source {
  id: string;
  reference: string;
  checkedAt: string;
  appliesOn: string;
  weekday: number; // Seoul local weekday, Sunday = 0
  status: "published" | "field" | "scheduled" | "fixture";
}

export interface Hours {
  opens: string;
  closes: string;
}
export interface Evidence {
  value: string | null;
  sourceId: string;
  status: "confirmed" | "scheduled" | "unverified";
}
export interface Place {
  id: string;
  name: string;
  kind: "area" | "meal" | "toilet" | "stop" | "event";
  sourceId: string;
  direction?: string;
  coordinates?: [number, number]; // latitude, longitude
  hours?: Hours;
  costWon?: number | null;
  lastOrder?: Evidence;
  exitBy?: Evidence;
  entrance?: Evidence;
  entrancePhoto?: Evidence;
  mainRoad?: Evidence;
}

export interface Leg {
  id: string;
  from: string;
  to: string;
  kind: "walk" | "ride";
  minutes: number | null;
  costWon: number | null;
  sourceId: string;
  departureAt?: string;
  direction?: string;
}

// A surveyed or fixture route with directed legs in travel order.
export interface Route {
  id: string;
  mealId: string;
  toiletId?: string;
  legIds: string[];
  mealMinutes: number;
  strollMinutes: number;
  tags: string[];
  sourceId: string;
}

export interface SeoulSnapshot {
  id: string;
  asOf: string;
  kind: "published" | "fixture";
  sources: Source[];
  places: Place[];
  legs: Leg[];
  routes: Route[];
}
