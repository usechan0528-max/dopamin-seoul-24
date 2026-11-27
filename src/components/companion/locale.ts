"use client";
import { translate } from "../traveler/labels";
import { useEffect, useSyncExternalStore } from "react";
import type { Language } from "@/services/room-messaging";
const locales = ["ko", "en", "ja", "zh-CN", "zh-TW"] as const;
export type DisplayLocale = (typeof locales)[number];
function current(): DisplayLocale {
  const saved = localStorage.getItem("nightmate.locale");
  return locales.find((locale) => locale === saved) ?? "ko";
}
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener("nightmate-language", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("nightmate-language", callback);
  };
}
export function useCompanionLocale() {
  const locale = useSyncExternalStore(subscribe, current, () => "ko" as const);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(locale, "brand");
    document.querySelector('meta[name="description"]')?.setAttribute("content", translate(locale, "description"));
  }, [locale]);
  function setLocale(next: Language) {
    localStorage.setItem("nightmate.locale", next);
    document.documentElement.lang = next;
    window.dispatchEvent(new Event("nightmate-language"));
  }
  return {
    language: locale,
    setLanguage: setLocale,
    t: (key: string) => translateLabel(locale, key),
  };
}
const labels: Record<string, string[]> = {
  "비용 미확인": ["Cost unconfirmed", "費用未確認", "费用待确认", "費用待確認"],
  "모집할 식사 일정 선택": ["Choose a meal to share", "募集する食事を選ぶ", "选择要招募的用餐行程", "選擇要招募的用餐行程"],
  "내 일정으로": ["My itinerary", "自分の旅程へ", "我的行程", "我的行程"],
  "식사 동행": ["Meal companions", "食事の同行者", "用餐旅伴", "用餐旅伴"],
  "선택한 식사 구간 모집": [
    "Share this meal",
    "この食事の同行者を募集",
    "发布此用餐行程",
    "發佈此用餐行程",
  ],
  "대화 언어": ["Chat language", "会話の言語", "聊天语言", "聊天語言"],
  "모집 마감": ["Recruitment closed", "募集終了", "招募已结束", "招募已結束"],
  마감까지: ["Time until closing", "締切まで", "距离截止", "距離截止"],
  "분 뒤": ["min from now", "分後", "分钟后", "分鐘後"],
  "식사 동행 모집하기": [
    "Post meal listing",
    "同行者を募集する",
    "发布用餐招募",
    "發佈用餐招募",
  ],
  "다시 연결": ["Reconnect", "再接続", "重新连接", "重新連線"],
  "모집 중인 식사 동행이 없어요.": [
    "No open meal listings.",
    "募集中の食事はありません。",
    "暂无用餐招募。",
    "暫無用餐招募。",
  ],
  식사: ["Meal", "食事", "用餐", "用餐"],
  원: ["KRW", "ウォン", "韩元", "韓元"],
  마감: ["Closes", "締切", "截止", "截止"],
  "승인 완료": ["Approved", "承認済み", "已批准", "已核准"],
  "다른 동행이 결정됐어요.": [
    "Another traveler was selected.",
    "別の同行者に決まりました。",
    "已选定其他旅伴。",
    "已選定其他旅伴。",
  ],
  "동행 방 열기": ["Open chat", "チャットを開く", "进入聊天室", "進入聊天室"],
  "신청을 기다리고 있어요.": [
    "Waiting for applications.",
    "参加申請を待っています。",
    "正在等待申请。",
    "正在等待申請。",
  ],
  신청자: ["Applicant", "申請者", "申请人", "申請人"],
  승인: ["Approve", "承認", "批准", "核准"],
  "승인 대기 중": ["Awaiting approval", "承認待ち", "等待批准", "等待核准"],
  "동행 신청": ["Request to join", "参加を申請", "申请加入", "申請加入"],
  "혼자 일정 계속하기": [
    "Continue solo",
    "一人で旅程を続ける",
    "独自继续行程",
    "獨自繼續行程",
  ],
  "동행 목록으로": ["Meal listings", "同行者一覧へ", "旅伴列表", "旅伴列表"],
  "동행 방": ["Companion chat", "同行者チャット", "旅伴聊天", "旅伴聊天"],
  "대화 연결 중": [
    "Connecting to chat",
    "チャットに接続中",
    "正在连接聊天",
    "正在連線聊天",
  ],
  "대화가 종료됐어요.": [
    "This chat has ended.",
    "チャットは終了しました。",
    "聊天已结束。",
    "聊天已結束。",
  ],
  "실시간 연결됨": ["Live", "接続済み", "已实时连接", "已即時連線"],
  "대화 동기화 중": [
    "Syncing chat",
    "チャットを同期中",
    "正在同步聊天",
    "正在同步聊天",
  ],
  "연결 재시도 중": [
    "Reconnecting",
    "再接続中",
    "正在重新连接",
    "正在重新連線",
  ],
  "다시 연결 중": ["Reconnecting", "再接続中", "正在重新连接", "正在重新連線"],
  대화: ["Conversation", "会話", "对话", "對話"],
  "내 대화 언어": [
    "My chat language",
    "自分の会話言語",
    "我的聊天语言",
    "我的聊天語言",
  ],
  나: ["Me", "自分", "我", "我"],
  동행: ["Companion", "同行者", "旅伴", "旅伴"],
  "번역 보기": ["Show translation", "翻訳を表示", "查看翻译", "查看翻譯"],
  메시지: ["Message", "メッセージ", "消息", "訊息"],
  보내기: ["Send", "送信", "发送", "傳送"],
  "나가기 · 차단 · 신고": [
    "Leave, block or report",
    "退出・ブロック・通報",
    "退出、屏蔽或举报",
    "退出、封鎖或檢舉",
  ],
  "나가거나 상대를 차단하면 두 사람의 대화가 종료돼요.": [
    "Leaving or blocking ends the chat for both travelers.",
    "退出またはブロックすると、双方のチャットが終了します。",
    "退出或屏蔽会结束双方的聊天。",
    "退出或封鎖會結束雙方的聊天。",
  ],
  "방 나가기": ["Leave chat", "チャットを退出", "退出聊天", "退出聊天"],
  "상대 차단": ["Block companion", "同行者をブロック", "屏蔽旅伴", "封鎖旅伴"],
  "신고 사유": ["Reason for reporting", "通報理由", "举报原因", "檢舉原因"],
  "신고 접수": ["Submit report", "通報する", "提交举报", "送出檢舉"],
  "신고를 접수했어요.": [
    "Report received.",
    "通報を受け付けました。",
    "举报已收到。",
    "已收到檢舉。",
  ],
  "번역을 불러오지 못했어요. 원문을 확인해 주세요.": [
    "Translation unavailable. The original is shown.",
    "翻訳を取得できません。原文をご覧ください。",
    "暂时无法翻译，请查看原文。",
    "暫時無法翻譯，請查看原文。",
  ],
  "동행 서비스에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.": [
    "Could not connect. Please try again.",
    "接続できません。もう一度お試しください。",
    "无法连接，请重试。",
    "無法連線，請重試。",
  ],
  "모집이 마감됐어요.": [
    "This listing has closed.",
    "募集は終了しました。",
    "招募已结束。",
    "招募已結束。",
  ],
  "이 방의 대화가 종료됐어요.": [
    "This chat has ended.",
    "チャットは終了しました。",
    "聊天已结束。",
    "聊天已結束。",
  ],
  "요청을 처리하지 못했어요. 다시 시도해 주세요.": [
    "Request failed. Please try again.",
    "処理できませんでした。もう一度お試しください。",
    "操作失败，请重试。",
    "操作失敗，請重試。",
  ],
  "연결을 확인해 주세요.": [
    "Check your connection.",
    "接続を確認してください。",
    "请检查连接。",
    "請檢查連線。",
  ],
};
export function translateLabel(locale: DisplayLocale, key: string) {
  return labels[key]?.[locales.indexOf(locale) - 1] ?? key;
}
