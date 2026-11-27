"use client";

import { displayQuestion, type QuestionTranslations } from "@/lib/clarification";
import { useCompanionLocale } from "../companion/locale";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ensureAnonymousSession } from "@/lib/anonymous-session";
import type { PrivatePlan, SavedCourse } from "@/types/private-plan";
import type { SeoulSnapshot } from "@/types/seoul-data";
import { PastVisits } from "./past-visits";
import { SavedVisits } from "./visit-feedback";
import { seongsuJamsil } from "../../../data/seoul/published/seongsu-jamsil";
import { PublishedCourse } from "./published-course";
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

function todayInSeoul() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
}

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
      code: typeof result?.code === "string" ? result.code : undefined,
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
  const { language: locale, setLanguage: setLocale } = useCompanionLocale();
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
  const [draft, setText] = useState<string | null>("");
  const text = draft ?? t("example");
  type Question = { text: string; language: Locale; translations?: QuestionTranslations };
  const [revisionQuestion, setRevisionQuestion] = useState<Question | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [date, setDate] = useState(todayInSeoul);
  const [plan, setPlan] = useState<PrivatePlan | null>(null);
  const [savedCourse, setSavedCourse] = useState<SavedCourse | null>(null);
  const [mealTime, setMealTime] = useState("19:00");
  const [mealMinutes, setMealMinutes] = useState(60);
  const matchesPublishedCourse = plan?.result.publishedCourseId === seongsuJamsil.id;
  const [showChoices, setShowChoices] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [error, setError] = useState<Label | "">("");
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(true);
  const [customChange, setCustomChange] = useState("");
  const [extended, setExtended] = useState(true);
  const courseDialog = useRef<HTMLDialogElement>(null);
  const [courseOpen, setCourseOpen] = useState(false);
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
      if (new URLSearchParams(location.search).get("course") === "meal") {
        setCourseOpen(true);
        courseDialog.current?.showModal();
      }
      const id = localStorage.getItem(storageKey);
      if (!id) return;
      setBusy(true);
      setError("");
      setRetry(null);
      request("/api/plans/" + encodeURIComponent(id))
        .then((data) => {
          if (!live) return;
          if ("courseDate" in data) {
            setSavedCourse(data);
            setDate(data.courseDate);
            setPlan(null);
            setShowChoices(false);
            return;
          }
          setSavedCourse(null);
          if (data.result.publishedCourseId) setMealTime(data.request.startAt.slice(11, 16));
          setPlan(data);
          if (conflict.current) {
            setError("stale");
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
            setError("missing");
            return;
          }
          setError("error");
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
        const prompt = { text: data.question, language: body.locale as Locale, translations: data.translations };
        if (path.endsWith("/revisions")) setRevisionQuestion(prompt);
        else {
          setQuestion(prompt);
          original.current?.focus();
        }
        return;
      }
      setRevisionQuestion(null);
      setQuestion(null);
      if ("courseDate" in data) {
        setSavedCourse(data);
        setDemoMode(false);
        setDate(data.courseDate);
        setPlan(null);
        courseDialog.current?.close();
      } else {
        setSavedCourse(null);
        if (data.result.publishedCourseId) setMealTime(data.request.startAt.slice(11, 16));
        setPlan(data);
      }
      localStorage.setItem(storageKey, data.id);
      localStorage.setItem(
        storageKey + ".preview",
        choices ? data.id + ":" + data.version : "",
      );
      setShowChoices(choices);
    } catch (e) {
      if ((e as { code?: string }).code === "completed_segment_changed") {
        // Retrying or reloading cannot succeed; the same request is refused again.
        pending.current = null;
        setError("completedLocked");
        return;
      }
      if ((e as { status?: number }).status === 409 && plan) {
        conflict.current = true;
        setRestoreAttempt((n) => n + 1);
      } else setRetry(() => () => void submit(path, body, choices));
      setError("error");
    } finally {
      setBusy(false);
    }
  }

  function courseSaveControls(tripDate: string) {
    return <div className={styles.actions}>
      <p>{tripDate}</p>
      <label>{t("mealStart")} <input type="time" value={mealTime} onChange={e => setMealTime(e.target.value)} /></label>
      <label>{t("mealDuration")} <select value={mealMinutes} onChange={e => setMealMinutes(Number(e.target.value))}>
        {[30, 60, 90].map(minutes => <option key={minutes} value={minutes}>{minutes}</option>)}
      </select></label>
      <button className={styles.primary} type="button" disabled={busy || !mealTime || !tripDate}
        onClick={() => void submit("/api/plans", { courseId: seongsuJamsil.id, seoulDate: tripDate, mealTime, mealMinutes }, false)}>
        {t("choose")}
      </button>
    </div>;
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
          <span className={styles.brand}>{t("brand")}</span>
          <Link className={styles.nav} href="/rooms">
            {t("rooms")}
          </Link>
          <select
            id="display-language"
            aria-label={t("language")}
            value={locale}
            onChange={(e) => setLocale(e.target.value as Locale)}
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
                {
                  text: text.trim(),
                  locale,
                  seoulDate: date,
                  useFeedback,
                  snapshotId: demoMode ? snapshot.id : seongsuJamsil.id,
                },
                true,
              );
            }}
          >
            <div className={styles.composer}>
              <label htmlFor="trip-text">{t("request")}</label>
              <textarea
                ref={original}
                id="trip-text"
                required
                value={text}
                placeholder={t("placeholder")}
                onChange={(e) => setText(e.target.value)}
              />
              <div className={styles.inputTools}>
                <VoiceInput
                  locale={locale}
                  disabled={busy}
                  onError={(key) => {
                    setRetry(null);
                    setError(key);
                  }}
                  onText={(value) => {
                    setText((old) => [old ?? t("example"), value].filter(Boolean).join(" "));
                    original.current?.focus();
                  }}
                />
                <button type="button" aria-haspopup="dialog" onClick={() => {
                  setCourseOpen(true);
                  courseDialog.current?.showModal();
                }}>
                  {t("recommendedCourse")}
                </button>
              </div>
            </div>
            <div className={styles.dateRow}>
              <label htmlFor="trip-date">{t("date")}</label>
              <input
                type="date"
                id="trip-date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            {demoMode && (
              <div>
                <p>{t("demoSource")}</p>
                <button type="button" onClick={() => {
                  setDemoMode(false);
                  setDate(todayInSeoul());
                  setPlan(null);
                  setShowChoices(false);
                  setQuestion(null);
                }}>{t("realCourseSearch")}</button>
              </div>
            )}
            <label className={styles.feedbackToggle}>
              {t("useFeedback")}
              <span className={styles.switchControl}>
                <span aria-hidden="true">{useFeedback ? "ON" : "OFF"}</span>
                <input type="checkbox" role="switch" checked={useFeedback}
                  onChange={(event) => setUseFeedback(event.target.checked)} />
              </span>
            </label>
            {question && (
              <div><p role="status">
                <strong>{t("question")}</strong> · {displayQuestion(question.text, question.language, locale, question.translations)}
              </p><button type="button" onClick={() => { setCourseOpen(true); courseDialog.current?.showModal(); }}>
                {t("openRealCourse")}
              </button></div>
            )}
              <button
                className={styles.primary}
                disabled={busy || !text.trim()}
              >
                {t(busy ? "loading" : "submit")}
              </button>
          </form>
          <dialog ref={courseDialog} className={styles.courseDialog}
            aria-labelledby="course-dialog-title" onClose={() => setCourseOpen(false)}>
            <div className={styles.dialogHeader}>
                <h2 id="course-dialog-title">{t("recommendedCourse")}</h2>
                <button type="button" onClick={() => courseDialog.current?.close()}>{t("closeCourse")}</button>
            </div>
            {courseOpen && <div className={styles.dialogBody}>
              <PublishedCourse locale={locale} expanded />
              {courseSaveControls(demoMode ? todayInSeoul() : date)}
              {error && <p role="alert">{t(error)}</p>}
              <button type="button" onClick={() => {
                courseDialog.current?.close();
                setDemoMode(true);
                setText(null);
                setDate(snapshot.asOf);
                original.current?.focus();
              }}>{t("sample")}</button>
            </div>}
          </dialog>
        </section>
        {error && (
          <div role="alert" className={styles.alert}>
            {t(error)}{" "}
            {retry && (
              <button disabled={busy} onClick={retry}>
                {t("retry")}
              </button>
            )}
          </div>
        )}
        {savedCourse && (
          <section className={styles.section} aria-live="polite">
            <h2>{t("saved")}</h2>
            <p>{savedCourse.courseDate} · {savedCourse.meal.startAt.slice(11, 16)}</p>
            <Link className={styles.buttonLink} href={{ pathname: "/rooms", query: { planId: savedCourse.id, segmentId: savedCourse.meal.id } }}>
              {t("join")}
            </Link>
            <PublishedCourse locale={locale} expanded serviceDate={savedCourse.courseDate} />
          </section>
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
                      <p role="status">{displayQuestion(revisionQuestion.text, revisionQuestion.language, locale, revisionQuestion.translations)}</p>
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
            {!matchesPublishedCourse && <h2>{t(selected ? "after" : "compare")}</h2>}
            {matchesPublishedCourse && <>
              <PublishedCourse locale={locale} request={plan.request} evidence={plan.result.courseEvidence} />
              {courseSaveControls(plan.request.startAt.slice(0, 10))}
            </>}
            {!plan.result.candidates.length && !matchesPublishedCourse && (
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
