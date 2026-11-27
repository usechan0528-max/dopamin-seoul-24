"use client";
import { placeName } from "@/lib/place-name";
import { useCompanionLocale } from "./locale";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  languageNames,
  type Language,
  type Listing,
} from "@/services/room-messaging";
import { api, errorText, requestId, seoulTime } from "./client";
export function Listings({
  planId,
  segmentId,
  names,
}: {
  planId?: string;
  segmentId?: string;
  names: Record<string, string>;
}) {
  const [rows, setRows] = useState<Listing[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { language, setLanguage, t } = useCompanionLocale();
  const [minutes, setMinutes] = useState(15);
  const [published, setPublished] = useState(false);
  const key = useRef("");
  const refreshNumber = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++refreshNumber.current;
    try {
      const listings = await api<Listing[]>("/api/listings");
      if (current !== refreshNumber.current) return;
      setRows(listings);
      setReady(true);
      setError("");
    } catch (e) {
      if (current === refreshNumber.current) setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const timer = setInterval(refresh, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);
  async function action(path: string, body: unknown, onSuccess?: () => void) {
    setBusy(true);
    try {
      await api(path, body);
      onSuccess?.();
      await refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="companion">
      <Link href="/">{t("내 일정으로")}</Link>
      <h1>{t("식사 동행")}</h1>
      {!planId && <Link href="/?course=meal">{t("모집할 식사 일정 선택")}</Link>}
      {planId && segmentId && !published && (
        <section>
          <h2>{t("선택한 식사 구간 모집")}</h2>
          <label>
            {t("대화 언어")}
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
            >
              {Object.entries(languageNames).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("마감까지")}
            <select
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            >
              {[5, 15, 30, 60].map((n) => (
                <option key={n} value={n}>
                  {n} {t("분 뒤")}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy}
            onClick={() => {
              key.current ||= requestId();
              void action(
                "/api/listings",
                {
                  requestId: key.current,
                  planId,
                  segmentId,
                  language,
                  deadline: new Date(
                    Date.now() + minutes * 60000,
                  ).toISOString(),
                },
                () => setPublished(true),
              );
            }}
          >
            {t("식사 동행 모집하기")}
          </button>
        </section>
      )}
      {error && (
        <p role="alert">
          {t(error)}{" "}
          <button onClick={() => void refresh()}>{t("다시 연결")}</button>
        </p>
      )}
      {ready && !rows.length && <p>{t("모집 중인 식사 동행이 없어요.")}</p>}
      {rows.map((row) => (
        <section key={row.id} data-listing-id={row.id}>
          <h2>
            {placeName(language, row.segment.placeId, names[row.segment.placeId])} · {t("식사")}
          </h2>
          <p>
            {seoulTime(row.segment.startAt, language)} –{" "}
            {seoulTime(row.segment.endAt, language)}
          </p>
          <p>
            {row.segment.costWon == null ? t("비용 미확인") : row.segment.costWon.toLocaleString(language) + " " + t("원")} ·{" "}
            {new Intl.DisplayNames([language], { type: "language" }).of(row.language)}
          </p>
          <p>
            {row.status === "open"
              ? t("마감") + " " + seoulTime(row.deadline, language)
              : row.status === "expired"
                ? t("모집 마감")
                : t(
                    row.roomId
                      ? "승인 완료"
                      : row.mine
                        ? "모집 마감"
                        : "다른 동행이 결정됐어요.",
                  )}
          </p>
          {row.roomId ? (
            <a href={"/rooms/" + row.roomId}>{t("동행 방 열기")}</a>
          ) : row.status === "open" ? (
            row.mine ? (
              <>
                {row.applications.length === 0 && (
                  <p>{t("신청을 기다리고 있어요.")}</p>
                )}
                {row.applications.map((id, i) => (
                  <button
                    key={id}
                    disabled={busy}
                    onClick={() =>
                      void action("/api/applications/" + id + "/approval", {})
                    }
                  >
                    {t("신청자")} {i + 1} {t("승인")}
                  </button>
                ))}
              </>
            ) : (
              <button
                disabled={busy || row.applied}
                onClick={() =>
                  void action("/api/listings/" + row.id + "/applications", {})
                }
              >
                {t(row.applied ? "승인 대기 중" : "동행 신청")}
              </button>
            )
          ) : (
            <Link href="/">{t("혼자 일정 계속하기")}</Link>
          )}
        </section>
      ))}
    </main>
  );
}
