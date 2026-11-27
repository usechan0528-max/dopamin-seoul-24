import { useEffect, useState } from "react";
import type { PrivatePlan } from "@/types/private-plan";
import type { SeoulSnapshot } from "@/types/seoul-data";
import { CandidateCard } from "./candidate-card";
import { translate, type Locale } from "./labels";
import { SavedVisits, type VisitRequest } from "./visit-feedback";
import styles from "./traveler.module.css";

export function PastVisits({
  ids,
  request,
  locale,
  snapshot,
  onMissing,
}: {
  ids: string[];
  request: VisitRequest;
  locale: Locale;
  snapshot: SeoulSnapshot;
  onMissing: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState("");
  const [revision, reload] = useState(0);
  const [result, setResult] = useState<{
    id: string;
    plan: PrivatePlan | null;
  } | null>(null);
  const id = ids.includes(chosen) ? chosen : ids[0];
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  useEffect(() => {
    if (!id || !open) return;
    let live = true;
    request("/api/plans/" + encodeURIComponent(id))
      .then((response) => {
        if (!live) return;
        const plan = response as PrivatePlan;
        if (plan.selected) setResult({ id, plan });
        else onMissing(id);
      })
      .catch((error) => {
        if (!live) return;
        if (error.status === 404) onMissing(id);
        else setResult({ id, plan: null });
      });
    return () => {
      live = false;
    };
  }, [id, open, revision, request, onMissing]);
  if (!ids.length) return null;
  const plan = result?.id === id ? result.plan : null;
  const index = ids.indexOf(id);
  function refresh() {
    setResult(null);
    reload((n) => n + 1);
  }
  return (
    <details
      className={styles.pastVisits}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t("pastVisits")}</summary>
      {open && (
        <>
          {ids.length > 1 && (
            <div className={styles.actions}>
              <button
                type="button"
                disabled={index === 0}
                onClick={() => setChosen(ids[index - 1])}
              >
                {t("newerTrip")}
              </button>
              <span>
                {index + 1} / {ids.length}
              </span>
              <button
                type="button"
                disabled={index === ids.length - 1}
                onClick={() => setChosen(ids[index + 1])}
              >
                {t("olderTrip")}
              </button>
            </div>
          )}
          {result?.id !== id && <p role="status">{t("loading")}</p>}
          {result?.id === id && !plan && (
            <p role="alert">
              {t("readVisitError")}{" "}
              <button type="button" onClick={refresh}>
                {t("retry")}
              </button>
            </p>
          )}
          {plan?.selected && (
            <>
              <h3>
                {new Intl.DateTimeFormat(locale, {
                  timeZone: "Asia/Seoul",
                  dateStyle: "long",
                }).format(new Date(plan.selected.request.startAt))}
              </h3>
              <SavedVisits
                key={plan.id + ":" + plan.version}
                locale={locale}
                request={request}
                plan={plan}
                onStale={refresh}
              >
                {(renderVisit) => (
                  <CandidateCard
                    locale={locale}
                    snapshot={snapshot}
                    candidate={plan.selected!}
                    renderVisit={renderVisit}
                  />
                )}
              </SavedVisits>
            </>
          )}
        </>
      )}
    </details>
  );
}
