import { useEffect, useState, type ReactNode } from "react";
import type { PrivatePlan } from "@/types/private-plan";
import type { Segment } from "@/types/itinerary";
import { translate, type Locale } from "./labels";
import styles from "./traveler.module.css";

export type VisitRequest = (
  path: string,
  payload?: Record<string, unknown>,
) => Promise<unknown>;

type Reason = "stroll" | "long_walk" | "wait";
type Visit = {
  segment_id: string;
  rating: number | null;
  reason: Reason | null;
  note: string | null;
};
type Change =
  | { action: "complete" | "delete" }
  | {
      action: "save";
      rating: number;
      reason: Reason | null;
      note: string | null;
    };
const reasonLabel = {
  stroll: "strollLiked",
  long_walk: "tooLong",
  wait: "waited",
} as const;
const segmentReason: Partial<Record<Segment["kind"], Reason>> = {
  stroll: "stroll",
  walk: "long_walk",
  ride: "long_walk",
  meal: "wait",
};

export function SavedVisits({
  plan,
  locale,
  request,
  onStale,
  onVisited,
  children,
}: {
  plan: PrivatePlan;
  locale: Locale;
  request: VisitRequest;
  onVisited?: (id: string) => void;
  onStale: () => void;
  children: (renderVisit: (segment: Segment) => ReactNode) => ReactNode;
}) {
  const path = "/api/plans/" + plan.id + "/feedback";
  const [visits, setVisits] = useState<Visit[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    request(path)
      .then((result) => {
        if (!live) return;
        const rows = (result as { visits: Visit[] }).visits;
        setVisits(rows);
        if (rows.length) onVisited?.(plan.id);
        setStatus("ready");
      })
      .catch(() => {
        if (live) setStatus("failed");
      });
    return () => {
      live = false;
    };
  }, [path, request, attempt, onVisited, plan.id]);

  async function write(segmentId: string, change: Change) {
    try {
      const result = (await request(path, {
        ...change,
        segmentId,
        baseVersion: plan.version,
      })) as { visit: Visit };
      onVisited?.(plan.id);
      setVisits((old) => [
        ...old.filter((v) => v.segment_id !== segmentId),
        result.visit,
      ]);
    } catch (error) {
      if ((error as { status?: number }).status === 409) onStale();
      throw error;
    }
  }
  return (
    <>
      {status === "failed" && (
        <div className={styles.alert} role="alert">
          {translate(locale, "readVisitError")}{" "}
          <button
            type="button"
            onClick={() => {
              setStatus("loading");
              retry((n) => n + 1);
            }}
          >
            {translate(locale, "retry")}
          </button>
        </div>
      )}
      {children(
        (segment) =>
          status === "ready" && (
            <VisitEditor
              locale={locale}
              kind={segment.kind}
              visit={visits.find((v) => v.segment_id === segment.id)}
              write={(change) => write(segment.id, change)}
            />
          ),
      )}
    </>
  );
}

function VisitEditor({
  locale,
  kind,
  visit,
  write,
}: {
  locale: Locale;
  kind: Segment["kind"];
  visit?: Visit;
  write: (change: Change) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState("");
  const [reason, setReason] = useState<Reason | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const choice = segmentReason[kind];

  function edit() {
    setRating(visit?.rating ? String(visit.rating) : "");
    setReason(visit?.reason ?? "");
    setNote(visit?.note ?? "");
    setError(false);
    setEditing(true);
  }
  async function submit(change: Change) {
    setBusy(true);
    setError(false);
    try {
      await write(change);
      if (change.action === "complete") edit();
      else setEditing(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.visit} aria-busy={busy}>
      {!visit && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit({ action: "complete" })}
        >
          {t("markVisit")}
        </button>
      )}
      {visit &&
        (editing ? (
          <form
            className={styles.visitEditor}
            onSubmit={(event) => {
              event.preventDefault();
              void submit({
                action: "save",
                rating: Number(rating),
                reason: reason || null,
                note: note.trim() || null,
              });
            }}
          >
            <label>
              {t("rating")}
              <select
                required
                value={rating}
                disabled={busy}
                onChange={(event) => setRating(event.target.value)}
              >
                <option value="">{t("selectRating")}</option>
                {[1, 2, 3, 4, 5].map((value) => (
                  <option key={value} value={value}>
                    {value} / 5 ★
                  </option>
                ))}
              </select>
            </label>
            {choice && (
              <label>
                {t("reason")}
                <select
                  value={reason}
                  disabled={busy}
                  onChange={(event) =>
                    setReason(event.target.value as Reason | "")
                  }
                >
                  <option value="">{t("noReason")}</option>
                  <option value={choice}>{t(reasonLabel[choice])}</option>
                </select>
              </label>
            )}
            <label>
              {t("visitNote")}
              <input
                value={note}
                disabled={busy}
                onChange={(event) =>
                  setNote([...event.target.value].slice(0, 140).join(""))
                }
              />
            </label>
            <div className={styles.actions}>
              <button className={styles.primary} disabled={busy || !rating}>
                {t("saveVisit")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setError(false);
                }}
              >
                {t(visit.rating ? "cancelVisit" : "skipVisit")}
              </button>
            </div>
          </form>
        ) : (
          <>
            <span>
              {t("visited")}
              {visit.rating && " · ★ " + visit.rating + " / 5"}
            </span>
            {visit.reason && <span>{t(reasonLabel[visit.reason])}</span>}
            {visit.note && <p>{visit.note}</p>}
            <div className={styles.actions}>
              <button type="button" disabled={busy} onClick={edit}>
                {t(visit.rating ? "editVisit" : "rateVisit")}
              </button>
              {visit.rating && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void submit({ action: "delete" })}
                >
                  {t("deleteVisit")}
                </button>
              )}
            </div>
          </>
        ))}
      {error && (
        <p role="alert" className={styles.alert}>
          {t("writeVisitError")}
        </p>
      )}
    </div>
  );
}
