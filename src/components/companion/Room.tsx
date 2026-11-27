"use client";
import { placeName } from "@/lib/place-name";
import { useCompanionLocale } from "./locale";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ProposalPanel } from "./proposals";

import {
  languageNames,
  mergeMessages,
  type RoomMessage,
  type SharedMeal,
  type Language,
} from "@/services/room-messaging";
import { api, CompanionError, errorText, requestId, seoulTime } from "./client";

type Page = {
  room: { shared_segment: SharedMeal };
  userId: string;
  messages: RoomMessage[];
};
export function Room({
  id,
  names,
}: {
  id: string;
  names: Record<string, string>;
}) {
  const path = "/api/rooms/" + id;
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [meal, setMeal] = useState<SharedMeal>();
  const [user, setUser] = useState("");
  const [closed, setClosed] = useState(false);
  const [status, setStatus] = useState("대화 연결 중");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const { language, setLanguage, t } = useCompanionLocale();
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ text: string; lang: Language; key: string } | null>(
    null,
  );
  const composer = useRef<HTMLTextAreaElement>(null);
  const sync = useRef<() => void>(() => {});
  useEffect(() => {
    if (closed) return;
    let alive = true,
      reading = false,
      again = false,
      cursor = 0,
      realtime = false;
    let subscribing = false;
    let unsubscribe: (() => void) | undefined;
    async function refresh() {
      if (!alive) return;
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        do {
          again = false;
          const page = await api<Page>(path + "/messages?after=" + cursor);
          if (!alive) return;
          if (!subscribing && !unsubscribe) {
            subscribing = true;
            void subscribe()
              .catch(() => {
                if (alive) setStatus("연결 재시도 중");
              })
              .finally(() => {
                subscribing = false;
              });
          }
          setMeal(page.room.shared_segment);
          setUser(page.userId);
          setMessages((old) => mergeMessages(old, page.messages));
          if (page.messages.length)
            cursor = page.messages[page.messages.length - 1].seq;
          if (page.messages.length === 100) again = true;
        } while (again && alive);
        setStatus(realtime ? "실시간 연결됨" : "대화 동기화 중");
      } catch (e) {
        if (!alive) return;
        if (e instanceof CompanionError && e.status === 403) {
          setClosed(true);
          setMessages([]);
        } else setStatus("연결 재시도 중");
      } finally {
        reading = false;
      }
    }
    sync.current = () => {
      void refresh();
    };
    void refresh();
    async function subscribe() {
      const { url, ticket } = await api<{ url: string; ticket: string }>(
        path + "/socket",
        {},
      );
      if (!alive) return;
      const socket = new WebSocket(url, ["nightmate", ticket]);
      socket.onopen = () => {
        realtime = true;
        void refresh();
      };
      socket.onmessage = () => {
        void refresh();
      };
      socket.onclose = () => {
        realtime = false;
        unsubscribe = undefined;
        if (alive) setStatus("다시 연결 중");
      };
      unsubscribe = () => socket.close();
    }
    window.addEventListener("online", sync.current);
    const timer = setInterval(refresh, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("online", sync.current);
      unsubscribe?.();
    };
  }, [id, path, closed]);
  function handleError(e: unknown) {
    if (e instanceof CompanionError && e.status === 403) {
      setClosed(true);
      setMessages([]);
    } else setError(errorText(e));
  }
  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    if (pending.current?.text !== text || pending.current.lang !== language)
      pending.current = { text, lang: language, key: requestId() };
    setBusy(true);
    setError("");
    try {
      await api(path + "/messages", {
        requestId: pending.current.key,
        original: text,
        language,
      });
      pending.current = null;
      setDraft("");
      sync.current();
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  }
  async function act(kind: "report" | "leave" | "block") {
    setBusy(true);
    setError("");
    try {
      await api(path + "/" + kind, kind === "report" ? { reason } : {});
      if (kind === "report") {
        setNotice("신고를 접수했어요.");
        setReason("");
      } else {
        setClosed(true);
        setMessages([]);
      }
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(false);
    }
  }
  async function translation(message: RoomMessage) {
    setError("");
    try {
      const result = await api<{ text: string | null }>(
        path + "/messages/" + message.id + "/translation",
        { locale: language },
      );
      if (result.text === null) {
        setError("번역을 불러오지 못했어요. 원문을 확인해 주세요.");
        return;
      }
      setMessages((old) =>
        old.map((m) =>
          m.id === message.id
            ? {
                ...m,
                translations: { ...m.translations, [language]: result.text! },
              }
            : m,
        ),
      );
    } catch (e) {
      handleError(e);
    }
  }
  return (
    <main className="companion">
      <Link href="/rooms">{t("동행 목록으로")}</Link>
      <h1>
        {meal
          ? (placeName(language, meal.placeId, names[meal.placeId])) + " · " + t("식사")
          : t("동행 방")}
      </h1>
      {closed ? (
        <p role="status">{t("대화가 종료됐어요.")}</p>
      ) : (
        <>
          {meal && (
            <p>
              {seoulTime(meal.startAt, language)} –{" "}
              {seoulTime(meal.endAt, language)} ·{" "}
              {meal.costWon == null ? t("비용 미확인") : meal.costWon.toLocaleString(language) + " " + t("원")}
            </p>
          )}
          <p role="status">{t(status)}</p>
          {meal && (
            <>
              <section>
                <h2>{t("대화")}</h2>
                <label>
                  {t("내 대화 언어")}
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as Language)}
                  >
                    {Object.entries(languageNames).map(([code, name]) => (
                      <option value={code} key={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <ol className="messages" aria-live="polite">
                  {messages.map((m) => (
                    <li key={m.id} data-own={m.sender_id === user}>
                      <strong>
                        {t(m.sender_id === user ? "나" : "동행")} ·{" "}
                        {new Intl.DisplayNames([language], { type: "language" }).of(m.language)}
                      </strong>
                      <p lang={m.language}>{m.original}</p>
                      {m.language !== language &&
                        (m.translations[language] ? (
                          <p lang={language}>{m.translations[language]}</p>
                        ) : (
                          <button onClick={() => void translation(m)}>
                            {t("번역 보기")}
                          </button>
                        ))}
                    </li>
                  ))}
                </ol>
                <ProposalPanel
                  roomId={id}
                  locale={language}
                  messageSequence={messages.at(-1)?.seq ?? 0}
                  onEdit={() => composer.current?.focus()}
                />
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <label>
                    {t("메시지")}
                    <textarea
                      ref={composer}
                      maxLength={2000}
                      value={draft}
                      disabled={busy}
                      onChange={(e) => setDraft(e.target.value)}
                    />
                  </label>
                  <button disabled={busy || !draft.trim()}>
                    {t("보내기")}
                  </button>
                </form>
              </section>
              <details>
                <summary>{t("나가기 · 차단 · 신고")}</summary>
                <p>
                  {t("나가거나 상대를 차단하면 두 사람의 대화가 종료돼요.")}
                </p>
                <button disabled={busy} onClick={() => void act("leave")}>
                  {t("방 나가기")}
                </button>
                <button disabled={busy} onClick={() => void act("block")}>
                  {t("상대 차단")}
                </button>
                <label>
                  {t("신고 사유")}
                  <textarea
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button
                  disabled={busy || !reason.trim()}
                  onClick={() => void act("report")}
                >
                  {t("신고 접수")}
                </button>
              </details>
            </>
          )}
          {error && <p role="alert">{t(error)}</p>}
          {notice && <p role="status">{t(notice)}</p>}
        </>
      )}
    </main>
  );
}
