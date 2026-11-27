"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ensureAnonymousSession } from "@/lib/anonymous-session";
import type { PrivatePlan } from "@/types/private-plan";
import type { SeoulSnapshot } from "@/types/seoul-data";
import { PastVisits } from "./past-visits";
import { SavedVisits } from "./visit-feedback";
import { CandidateCard } from "./candidate-card";
import {
  languageNames,
  locales,
  translate,
  type Label,
  type Locale,
} from "./labels";
import { VoiceInput } from "./voice-input";
import styles from "./traveler.module.css";

const storageKey = "nightmate.activePlan";

const reviewedKey = "nightmate.visitedPlans";

function readVisitedIds(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(reviewedKey) || "[]");
    return Array.isArray(ids)
      ? ids.filter(
          (id): id is string =>
            typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id),
        )
      : [];
  } catch {
    return [];
  }
}

async function request(path: string, body?: Record<string, unknown>) {
  await ensureAnonymousSession();
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
    },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok)
    throw Object.assign(new Error("Request failed"), {
      status: response.status,
    });
  return result;
}

function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export function Traveler({ snapshot }: { snapshot: SeoulSnapshot }) {
  const [locale, setLocale] = useState<Locale>("ko");
  const t = (key: Label) => translate(locale, key);
  const [visitedIds, setVisitedIds] = useState<string[]>([]);
  const rememberVisit = useCallback((id: string) => {
    const ids = readVisitedIds();
    if (!ids.includes(id)) {
      const next = [id, ...ids];
      localStorage.setItem(reviewedKey, JSON.stringify(next));
      setVisitedIds(next);
    }
  }, []);
  const forgetVisit = useCallback((id: string) => {
    const next = readVisitedIds().filter((old) => old !== id);
    localStorage.setItem(reviewedKey, JSON.stringify(next));
    setVisitedIds(next);
  }, []);
  const [useFeedback, setUseFeedback] = useState(true);
  const [text, setText] = useState("");
  const [revisionQuestion, setRevisionQuestion] = useState("");
  const [date, setDate] = useState(snapshot.asOf);
  const [plan, setPlan] = useState<PrivatePlan | null>(null);
  const [showChoices, setShowChoices] = useState(false);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(true);
  const [customChange, setCustomChange] = useState("");
  const [extended, setExtended] = useState(true);
  const original = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const conflict = useRef(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      if (!live) return;
      setVisitedIds(readVisitedIds());
      const language = localStorage.getItem("nightmate.locale") as Locale;
      if (locales.includes(language)) {
        setLocale(language);
        document.documentElement.lang = language;
      }
      const id = localStorage.getItem(storageKey);
      if (!id) return;
      setBusy(true);
      setError("");
      setRetry(null);
      request("/api/plans/" + encodeURIComponent(id))
        .then((data) => {
          if (!live) return;
          setPlan(data);
          if (conflict.current) {
            setError(
              translate(locales.includes(language) ? language : "ko", "stale"),
            );
            conflict.current = false;
          }
          setShowChoices(
            !data.selected ||
              localStorage.getItem(storageKey + ".preview") ===
                data.id + ":" + data.version,
          );
        })
        .catch((e) => {
          if (!live) return;
          if (e.status === 404) {
            localStorage.removeItem(storageKey);
            localStorage.removeItem(storageKey + ".preview");
            setPlan(null);
            setShowChoices(false);
            setError(
              translate(
                locales.includes(language) ? language : "ko",
                "missing",
              ),
            );
            return;
          }
          setError(
            translate(locales.includes(language) ? language : "ko", "error"),
          );
          setRetry(() => () => setRestoreAttempt((n) => n + 1));
        })
        .finally(() => {
          if (live) setBusy(false);
        });
    });
    return () => {
      live = false;
    };
  }, [restoreAttempt]);

  async function submit(
    path: string,
    body: Record<string, unknown>,
    choices: boolean,
  ) {
    const key = JSON.stringify([path, body]);
    if (pending.current?.key !== key) pending.current = { key, id: uuid() };
    setBusy(true);
    setError("");
    setRetry(null);
    try {
      const data = await request(path, {
        ...body,
        requestId: pending.current.id,
      });
      pending.current = null;
      if (data.kind === "clarification") {
        if (path.endsWith("/revisions")) setRevisionQuestion(data.question);
        else {
          setQuestion(data.question);
          original.current?.focus();
        }
        return;
      }
      setRevisionQuestion("");
      setQuestion("");
      setPlan(data);
      localStorage.setItem(storageKey, data.id);
      localStorage.setItem(
        storageKey + ".preview",
        choices ? data.id + ":" + data.version : "",
      );
      setShowChoices(choices);
    } catch (e) {
      if ((e as { status?: number }).status === 409 && plan) {
        conflict.current = true;
        setRestoreAttempt((n) => n + 1);
      } else setRetry(() => () => void submit(path, body, choices));
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }

  const selected = plan?.selected;
  const meal = selected?.segments.find((s) => s.kind === "meal");
  function change() {
    if (!plan || !selected) return;
    const text = [
      locked && t("lock"),
      extended && t("extend"),
      customChange.trim(),
    ]
      .filter(Boolean)
      .join(". ");
    void submit(
      "/api/plans/" + plan.id + "/revisions",
      { baseVersion: plan.version, text, locale },
      true,
    );
  }

  return (
    <main className={styles.shell}>
      <div className={styles.wrap}>
        <header className={styles.header}>
          <span className={styles.brand}>서울 나이트메이트</span>
          <Link className={styles.nav} href="/rooms">
            {t("rooms")}
          </Link>
          <select
            aria-label="Language"
            value={locale}
            onChange={(e) => {
              const next = e.target.value as Locale;
              setLocale(next);
              document.documentElement.lang = next;
              localStorage.setItem("nightmate.locale", next);
            }}
          >
            {locales.map((code, i) => (
              <option key={code} value={code}>
                {languageNames[i]}
              </option>
            ))}
          </select>
        </header>
        <section className={styles.intro}>
          <h1 className={styles.title}>{t("tonight")}</h1>
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              void submit(
                "/api/plans",
                { text: text.trim(), locale, seoulDate: date, useFeedback },
                true,
              );
            }}
          >
            <label htmlFor="trip-date">{t("date")}</label>
            <input
              type="date"
              id="trip-date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <label htmlFor="trip-text">{t("request")}</label>
            <textarea
              ref={original}
              id="trip-text"
              required
              value={text}
              placeholder={t("placeholder")}
              onChange={(e) => setText(e.target.value)}
            />
            <label className={styles.feedbackToggle}>
              <input
                type="checkbox"
                checked={useFeedback}
                onChange={(event) => setUseFeedback(event.target.checked)}
              />
              {t("useFeedback")}
            </label>
            {question && (
              <p role="status">
                <strong>{t("question")}</strong> · {question}
              </p>
            )}
            <div className={styles.actions}>
              <VoiceInput
                locale={locale}
                disabled={busy}
                onError={setError}
                onText={(value) => {
                  setText((old) => [old, value].filter(Boolean).join(" "));
                  original.current?.focus();
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setText(t("example"));
                  setDate(snapshot.asOf);
                  original.current?.focus();
                }}
              >
                {t("sample")}
              </button>
              <button
                className={styles.primary}
                disabled={busy || !text.trim()}
              >
                {t(busy ? "loading" : "submit")}
              </button>
            </div>
          </form>
        </section>
        {error && (
          <div role="alert" className={styles.alert}>
            {error}{" "}
            {retry && (
              <button disabled={busy} onClick={retry}>
                {t("retry")}
              </button>
            )}
          </div>
        )}
        {selected && plan && (
          <section className={styles.section}>
            <h2>{t("saved")}</h2>
            <SavedVisits
              key={plan.id + ":" + plan.version}
              plan={plan}
              locale={locale}
              request={request}
              onVisited={rememberVisit}
              onStale={() => {
                conflict.current = true;
                setRestoreAttempt((n) => n + 1);
              }}
            >
              {(renderVisit) => (
                <CandidateCard
                  renderVisit={renderVisit}
                  candidate={selected}
                  snapshot={snapshot}
                  locale={locale}
                >
                  <div className={styles.actions}>
                    <label>
                      <input
                        type="checkbox"
                        checked={locked}
                        onChange={(e) => setLocked(e.target.checked)}
                      />{" "}
                      {t("lock")}
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={extended}
                        onChange={(e) => setExtended(e.target.checked)}
                      />{" "}
                      {t("extend")}
                    </label>
                    {revisionQuestion && (
                      <p role="status">{revisionQuestion}</p>
                    )}
                    <label>
                      {t("revision")}{" "}
                      <input
                        value={customChange}
                        onChange={(e) => setCustomChange(e.target.value)}
                      />
                    </label>
                    <button
                      disabled={
                        busy || (!locked && !extended && !customChange.trim())
                      }
                      onClick={change}
                    >
                      {t("revise")}
                    </button>
                    {meal && (
                      <Link
                        className={styles.buttonLink}
                        href={{
                          pathname: "/rooms",
                          query: { planId: plan.id, segmentId: meal.id },
                        }}
                      >
                        {t("join")}
                      </Link>
                    )}
                  </div>
                </CandidateCard>
              )}
            </SavedVisits>
          </section>
        )}
        {plan && showChoices && (
          <section className={styles.section} aria-live="polite">
            <h2>{t(selected ? "after" : "compare")}</h2>
            {!plan.result.candidates.length && (
              <div className={styles.panel}>
                <h3>{t("empty")}</h3>
                <p>
                  {[
                    ...new Set(
                      plan.result.conflicts.map((c) =>
                        t(
                          c === "budget"
                            ? "budget"
                            : c === "deadline"
                              ? "deadline"
                              : "constraints",
                        ),
                      ),
                    ),
                  ].join(" · ")}
                </p>
                <button onClick={() => original.current?.focus()}>
                  {t("edit")}
                </button>
              </div>
            )}
            <div className={styles.cards}>
              {plan.result.candidates.map((candidate) => (
                <CandidateCard
                  key={candidate.id}
                  candidate={candidate}
                  previous={selected}
                  snapshot={snapshot}
                  locale={locale}
                >
                  <button
                    className={styles.primary}
                    disabled={busy}
                    onClick={() =>
                      void submit(
                        "/api/plans/" + plan.id + "/selections",
                        {
                          baseVersion: plan.version,
                          candidateId: candidate.id,
                        },
                        false,
                      )
                    }
                  >
                    {t("choose")}
                  </button>
                </CandidateCard>
              ))}
            </div>
          </section>
        )}
        <PastVisits
          ids={visitedIds.filter((id) => id !== plan?.id)}
          request={request}
          locale={locale}
          snapshot={snapshot}
          onMissing={forgetVisit}
        />
      </div>
    </main>
  );
}
