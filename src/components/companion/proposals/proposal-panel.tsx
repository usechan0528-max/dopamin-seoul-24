"use client";
import { translate } from "../../traveler/labels";
import { useCallback, useEffect, useRef, useState } from "react";
import { ensureAnonymousSession } from "@/lib/anonymous-session";
import type { ProposalCard, Question } from "@/services/chat-assistance";
import { placeName } from "@/lib/place-name";
import type { ProposalPanelProps } from "./index";

const labels = {
  ko: [
    "채팅 도움",
    "둘 다 켜면 이후 대화에서 식사 약속을 제안해요.",
    "검토 중인 제안",
    "확정한 약속",
    "수락",
    "거절",
    "대화에서 수정",
    "내가 수락했어요. 동행의 응답을 기다려요.",
    "거절됨",
    "이후",
    "제안 시각",
    "변경 전",
    "최신 제안을 확인해 주세요.",
    "연결을 확인하고 다시 시도해 주세요.",
    "처리 중",
    "버전",
    "조건을 좀 더 구체적으로 알려 주실래요?",
    "마지막 주문 전에 만날 수 있나요?",
    "영업시간 안에 식사를 마칠 수 있을까요?",
    "식사 예산을 조정할까요?",
    "이 장소의 운영 정보를 확인해 주실래요?",
  ],
  en: [
    "Chat assistance",
    "Turn it on together to suggest meal plans from new messages.",
    "Meal proposal",
    "Confirmed agreement",
    "Accept",
    "Decline",
    "Edit in chat",
    "Waiting for your companion",
    "Declined",
    "or later",
    "Proposed time",
    "Previously",
    "Review the latest version.",
    "Check your connection and retry.",
    "Updating",
    "Version",
    "Could you clarify the change?",
    "Can you meet before last orders?",
    "Can you finish within opening hours?",
    "Can you adjust the meal budget?",
    "Could you confirm the venue details?",
  ],
  ja: [
    "チャットサポート",
    "二人がオンにすると、その後の会話から食事の予定を提案します。",
    "食事の提案",
    "確定した約束",
    "承諾",
    "辞退",
    "チャットで変更",
    "相手の承諾待ち",
    "辞退済み",
    "以降",
    "提案時刻",
    "変更前",
    "最新の提案を確認してください。",
    "接続を確認して再試行してください。",
    "更新中",
    "版",
    "変更したい条件を教えてください。",
    "ラストオーダー前に会えますか？",
    "営業時間内に食事を終えられますか？",
    "食事の予算を調整しますか？",
    "お店の情報を確認できますか？",
  ],
  zhTW: [
    "聊天協助",
    "雙方開啟後，會根據接下來的對話提出用餐建議。",
    "用餐提案",
    "已確認的約定",
    "接受",
    "拒絕",
    "在聊天中修改",
    "等待旅伴接受",
    "已拒絕",
    "以後",
    "建議時間",
    "原定時間",
    "請確認最新提案。",
    "請確認連線並重試。",
    "更新中",
    "版本",
    "可以說明想更改的條件嗎？",
    "可以在最後點餐前見面嗎？",
    "可以在營業時間內用餐完畢嗎？",
    "要調整用餐預算嗎？",
    "可以確認店家資料嗎？",
  ],
  zhCN: [
    "聊天协助",
    "双方开启后，会根据接下来的对话提出用餐建议。",
    "用餐提案",
    "已确认的约定",
    "接受",
    "拒绝",
    "在聊天中修改",
    "等待旅伴接受",
    "已拒绝",
    "以后",
    "建议时间",
    "原定时间",
    "请确认最新提案。",
    "请确认连接并重试。",
    "更新中",
    "版本",
    "可以说明想更改的条件吗？",
    "可以在最后点餐前见面吗？",
    "可以在营业时间内用餐完毕吗？",
    "要调整用餐预算吗？",
    "可以确认店家资料吗？",
  ],
};
interface State {
  enabled: boolean;
  both: boolean;
  pending: boolean;
  conflict?: boolean;
  proposal: {
    version: number;
    card: ProposalCard;
    rejected: boolean;
    accepted: boolean;
    votes: number;
  } | null;
  agreement: { id: string; version: number; card: ProposalCard } | null;
}
const questions: Record<Question, number> = {
  clarify: 16,
  lastOrder: 17,
  closed: 18,
  budget: 19,
  evidence: 20,
};
export function ProposalPanel({
  roomId,
  locale,
  messageSequence,
  onEdit,
}: ProposalPanelProps) {
  const [state, setState] = useState<State | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const serial = useRef(0),
    writing = useRef(false);
  const lang = locale;
  const words = locale.startsWith("zh")
    ? /Hant|TW|HK|MO/i.test(lang)
      ? labels.zhTW
      : labels.zhCN
    : (labels[locale as "en" | "ko" | "ja"] ?? labels.ko);
  const query = useCallback(
    async (path: string, method = "GET", body?: object): Promise<State> => {
      await ensureAnonymousSession();
      const res = await fetch(
        "/api/rooms/" + encodeURIComponent(roomId) + "/" + path,
        {
          method,
          headers: {
            "Content-Type": "application/json",
          },
          body: body ? JSON.stringify(body) : undefined,
          cache: "no-store",
        },
      );
      if (!res.ok && res.status !== 409) throw Error(String(res.status));
      return res.json();
    },
    [roomId],
  );
  useEffect(() => {
    let alive = true,
      reading = false;
    async function refresh() {
      if (reading || writing.current) return;
      reading = true;
      const id = serial.current;
      try {
        let next = await query("assistance");
        if (alive && id === serial.current && next.pending)
          next = await query("proposals", "POST");
        if (alive && id === serial.current) {
          setState(next);
          setError(false);
        }
      } catch {
        if (alive && id === serial.current) setError(true);
      } finally {
        reading = false;
      }
    }
    void refresh();
    const timer = setInterval(refresh, 2500);
    window.addEventListener("online", refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("online", refresh);
    };
  }, [query, messageSequence]);
  async function act(path: string, method: string, body?: object) {
    if (writing.current) return;
    writing.current = true;
    serial.current++;
    setBusy(true);
    try {
      setState(await query(path, method, body));
      setError(false);
    } catch {
      setError(true);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  const p = state?.proposal,
    a = state?.agreement;
  const clock = (v: string) =>
    new Intl.DateTimeFormat(lang, {
      timeZone: "Asia/Seoul",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date(v));
  function details(card: ProposalCard) {
    const format = (v: string) =>
      new Intl.DateTimeFormat(lang, {
        timeZone: "Asia/Seoul",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(v));
    return (
      <>
        <p>
          <strong>{placeName(locale, card.placeId, card.placeName)}</strong> ·{" "}
          {card.costWon == null ? translate(locale, "unknownCost") : new Intl.NumberFormat(lang, {
            style: "currency",
            currency: "KRW",
          }).format(card.costWon)}
        </p>
        {card.lowerBound && (
          <p>
            {format(card.time)} {words[9]}
          </p>
        )}
        <p>
          {words[10]} <time dateTime={card.time}>{format(card.time)}</time> –{" "}
          {format(card.endAt)}
        </p>
        {Date.parse(card.time) !== Date.parse(card.previousTime) && (
          <p>
            {words[11]} {format(card.previousTime)}
          </p>
        )}
        {card.wish && <p>{card.wish}</p>}
        {card.question && <p>{words[questions[card.question]]}</p>}
      </>
    );
  }
  return (
    <section className="chat-assistance" lang={lang} aria-label={words[0]}>
      <label
        style={{ display: "flex", alignItems: "center", minHeight: 44, gap: 8 }}
      >
        <input
          type="checkbox"
          checked={state?.enabled ?? false}
          disabled={!state || busy}
          onChange={(e) =>
            void act("assistance", "PUT", { enabled: e.target.checked })
          }
        />
        {words[0]}
      </label>
      {!state?.both && <p>{words[1]}</p>}
      {a && (
        <article className="meal-vote confirmed" data-testid="agreement" data-id={a.id}>
          <h3>
            <span className="vote-label">{words[3]} · {words[15]} {a.version}</span>{" "}
            {clock(a.card.time)}
          </h3>
          {details(a.card)}
        </article>
      )}
      {p && p.version !== a?.version && (
        <article className="meal-vote" data-testid="proposal" data-version={p.version}>
          <h3>
            <span className="vote-label">{words[2]} · {words[15]} {p.version}</span>{" "}
            {clock(p.card.time)}
          </h3>
          {details(p.card)}
          {p.rejected ? (
            <p>{words[8]}</p>
          ) : (
            <>
              <p>
                  {p.votes === 0
                    ? ({ko: "아직 수락한 사람이 없어요.", en: "Neither person has accepted yet", ja: "二人とも確認待ち", "zh-CN": "双方待确认", "zh-TW": "雙方待確認"}[locale] ?? words[2])
                    : p.accepted
                    ? words[7]
                    : ({
                        ko: "동행이 수락했어요. 이제 내 차례예요.",
                        ja: "相手が承諾しました",
                        en: "Your companion accepted",
                        "zh-TW": "旅伴已接受",
                        "zh-CN": "旅伴已接受",
                      }[locale] ?? "✓")}{" "}
                  ({p.votes}/2)
              </p>
              <button
                disabled={
                  busy ||
                  p.accepted ||
                  !!p.card.question ||
                  state?.pending ||
                  error
                }
                onClick={() =>
                  void act("proposals/" + p.version + "/acceptances", "POST")
                }
              >
                {clock(p.card.time)} {words[4]}
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  void act("proposals/" + p.version + "/rejections", "POST")
                }
              >
                {words[5]}
              </button>
            </>
          )}
          {onEdit && <button className="edit-proposal" onClick={onEdit}>{words[6]}</button>}
        </article>
      )}
      <p aria-live="polite">
        {error
          ? words[13]
          : state?.conflict
            ? words[12]
            : state?.pending
              ? words[14]
              : ""}
      </p>
    </section>
  );
}
