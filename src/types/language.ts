import type { PlanChange, PlanRequest } from "./itinerary";

export const languageLocales = [
  "ko",
  "en",
  "ja",
  "zh-CN",
  "zh-TW",
  "zh-Hans",
  "zh-Hant",
] as const;
export type LanguageLocale = (typeof languageLocales)[number];
export function isLanguageLocale(value: unknown): value is LanguageLocale {
  return languageLocales.some((locale) => locale === value);
}

export interface LanguageContext {
  locale: LanguageLocale;
  seoulDate: string;
  places: readonly { id: string; names: readonly string[] }[];
  mode?: "plan" | "change";
  selectedMealId?: string;
}
export interface StartWindow {
  date: string;
  minMinute: number;
  maxMinute: number | null;
}
export interface InterpretedPlan {
  kind: "plan";
  originId: string;
  destinationId: string;
  budgetWon: number;
  start: StartWindow;
  arriveBy: { date: string; minute: number };
  preferences: string[];
  walkingPreference?: PlanRequest["walkingPreference"];
  requireToilet?: boolean;
}
export type LanguageFailure = {
  kind: "error";
  original: string;
  retryable: true;
};
export type Interpretation =
  | InterpretedPlan
  | { kind: "change"; change: PlanChange }
  | { kind: "clarification"; question: string; translations?: Partial<Record<LanguageLocale, string>> }
  | LanguageFailure;
export type Translation =
  { kind: "translated"; original: string; text: string } | LanguageFailure;
