import type { LanguageLocale } from "@/types/language";
export type Language = LanguageLocale;
export const languageNames: Partial<Record<Language, string>> = {
  ko: "한국어",
  en: "English",
  ja: "日本語",
  "zh-CN": "简体中文",
  "zh-TW": "繁體中文",
};

export interface RoomMessage {
  id: string;
  room_id: string;
  sender_id: string;
  seq: number;
  original: string;
  language: Language;
  translations: Partial<Record<Language, string>>;
}

export interface SharedMeal {
  snapshotId?: string;
  id: string;
  kind: "meal";
  placeId: string;
  startAt: string;
  endAt: string;
  costWon: number | null;
}

export interface Listing {
  id: string;
  segment: SharedMeal;
  language: Language;
  deadline: string;
  mine: boolean;
  applied: boolean;
  status: "matched" | "expired" | "open";
  applications: string[];
  roomId: string | null;
}

export function mergeMessages(
  current: RoomMessage[],
  incoming: RoomMessage[],
): RoomMessage[] {
  const messages = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.seq - b.seq);
}
