import type { Interpretation, LanguageLocale } from "../types/language";

export const questions = {
  ko: "어떤 장소와 시간, 예산을 원하시나요?",
  en: "Which places, times and budget should I use?",
  ja: "希望の場所、時間、予算を教えてください。",
  simplified: "请确认地点、时间和预算。",
  traditional: "請確認地點、時間和預算。",
};
export const exampleQuestions = {
  ko: "자유 입력 해석을 사용할 수 없습니다. 예시 요청을 불러와 수정하시겠어요?",
  en: "Free-text interpretation is unavailable. Would you edit the example request?",
  ja: "自由入力を解析できません。入力例を編集しますか？",
  simplified: "暂时无法解析自由输入。要编辑示例请求吗？",
  traditional: "暫時無法解析自由輸入。要編輯範例需求嗎？",
};
export const deadlineQuestions = {
  ko: "마지막 목적지에 몇 시까지 도착해야 하나요?",
  en: "When must you reach your final destination?",
  ja: "最終目的地には何時までに到着する必要がありますか？",
  simplified: "最晚几点要到达目的地？",
  traditional: "最晚幾點要抵達目的地？",
};
export const changeQuestions = {
  ko: "어떤 변경을 원하시나요? ‘식당 고정’ 또는 ‘30분 더’처럼 입력해 주세요.",
  en: "What would you change? Try ‘Keep restaurant’ or ‘30 more minutes’.",
  ja: "どう変更しますか？「食事場所を固定」や「あと30分」と入力してください。",
  simplified: "您希望怎样修改？可输入“固定餐厅”或“再待30分钟”。",
  traditional: "您希望怎樣修改？可輸入「固定餐廳」或「再待30分鐘」。",
};
export const placeQuestions = {
  ko: "장소의 정확한 이름이나 출구를 알려주시겠어요?",
  en: "Which exact place or exit did you mean?",
  ja: "正確な場所の名前か出口を教えてください。",
  simplified: "请确认具体的地点名称或出口。",
  traditional: "請確認具體的地點名稱或出口。",
};
export function clarify(locale: LanguageLocale, messages = questions): Extract<Interpretation, { kind: "clarification" }> {
  const key =
    locale === "zh-Hant" || locale === "zh-TW"
      ? "traditional"
      : locale === "zh-Hans" || locale === "zh-CN"
        ? "simplified"
        : locale;
  return { kind: "clarification", question: messages[key] };
}

export type QuestionTranslations = Partial<Record<LanguageLocale, string>>;

export function displayQuestion(
  text: string,
  source: LanguageLocale,
  locale: LanguageLocale,
  translations?: QuestionTranslations,
) {
  if (source === locale) return text;
  const messages = [questions, exampleQuestions, changeQuestions, deadlineQuestions, placeQuestions]
    .find((row) => Object.values(row).includes(text));
  return messages ? clarify(locale, messages).question : translations?.[locale] ?? text;
}
