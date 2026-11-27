import { placeName } from "@/lib/place-name";
import Image from "next/image";
import type { ReactNode } from "react";
import type { Candidate, Segment } from "@/types/itinerary";
import type { SeoulSnapshot } from "@/types/seoul-data";
import { translate as t, type Locale } from "./labels";
import styles from "./traveler.module.css";

function clock(value: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Seoul",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
}

export function CandidateCard({
  candidate,
  snapshot,
  locale,
  previous,
  renderVisit,
  children,
}: {
  candidate: Candidate;
  snapshot: SeoulSnapshot;
  locale: Locale;
  previous?: Candidate | null;
  renderVisit?: (segment: Segment) => ReactNode;
  children?: ReactNode;
}) {
  const source = candidate.snapshotId === snapshot.id ? snapshot : undefined;
  const place = (id: string) => source?.places.find((p) => p.id === id);
  const meal = candidate.segments.find((s) => s.kind === "meal");
  const restaurant = meal && place(meal.to);
  const money = (value: number) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "KRW",
      maximumFractionDigits: 0,
    }).format(value);
  const minute = (value: number) => value + " " + t(locale, "minute");
  const evidence = source?.sources.filter((s) =>
    candidate.segments.some((segment) => segment.sourceId === s.id),
  );
  const facts = [
    [
      t(locale, "arrival"),
      candidate.arrivalAt.slice(5, 10) +
        " " +
        clock(candidate.arrivalAt, locale),
      previous &&
        previous.arrivalAt.slice(5, 10) +
          " " +
          clock(previous.arrivalAt, locale),
    ],
    [
      t(locale, "slack"),
      minute(candidate.slackMinutes),
      previous && minute(previous.slackMinutes),
    ],
    [
      t(locale, "walk"),
      minute(candidate.walkingMinutes),
      previous && minute(previous.walkingMinutes),
    ],
    [
      t(locale, "cost"),
      money(candidate.totalCostWon),
      previous && money(previous.totalCostWon),
    ],
  ];
  return (
    <article className={styles.panel}>
      <p className={styles.depart}>
        {t(locale, "depart")}
        <strong>{clock(candidate.latestDepartureAt, locale)}</strong>
      </p>
      <h3>{restaurant ? placeName(locale, restaurant.id, restaurant.name) : t(locale, "meal")}</h3>
      {candidate.feedbackReason && (
        <p>
          {t(
            locale,
            candidate.feedbackReason === "stroll" ? "whyStroll" : "whyShort",
          )}
        </p>
      )}
      <dl className={styles.metrics}>
        {facts.map(([label, value, old]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {old && value !== old && (
                <>
                  <del>{old}</del> →{" "}
                </>
              )}
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <ol className={styles.route}>
        {candidate.segments.map((segment) => {
          const old = previous?.segments.find((row) => row.id === segment.id);
          return (
            <li key={segment.id}>
              <strong>
                {old &&
                  (old.startAt !== segment.startAt ||
                    old.endAt !== segment.endAt) && (
                    <>
                      <del>
                        {clock(old.startAt, locale)}–{clock(old.endAt, locale)}
                      </del>{" "}
                      →{" "}
                    </>
                  )}
                {segment.startAt.slice(0, 10) !==
                  candidate.request.startAt.slice(0, 10) &&
                  segment.startAt.slice(5, 10) + " "}
                {clock(segment.startAt, locale)}–
                {segment.endAt.slice(0, 10) !== segment.startAt.slice(0, 10) &&
                  segment.endAt.slice(5, 10) + " "}
                {clock(segment.endAt, locale)}
              </strong>{" "}
              · {t(locale, segment.kind)}
              {" · "}
              {placeName(locale, segment.to, place(segment.to)?.name)} (
              {old && old.minutes !== segment.minutes && (
                <>
                  <del>{old.minutes}</del> →{" "}
                </>
              )}
              {minute(segment.minutes)}){renderVisit?.(segment)}
            </li>
          );
        })}
      </ol>
      <details>
        <summary>{t(locale, "proof")}</summary>
        <p>
          {source?.kind === "fixture" && t(locale, "fixture")} ·{" "}
          {candidate.snapshotId}
        </p>
        {evidence?.map((s) => (
          <p key={s.id}>
            {s.id === "boundary-spec" ? t(locale, "demoSource") : s.reference} ·{" "}
            <time dateTime={s.checkedAt}>{s.checkedAt.slice(0, 10)}</time>
          </p>
        ))}
        {restaurant && (
          <>
            <p>
              {t(locale, "entrance")} ·{" "}
              {restaurant.entrance?.value ?? t(locale, "unknown")}
            </p>
            {restaurant.entrancePhoto?.status === "confirmed" &&
            restaurant.entrancePhoto.value ? (
              <figure>
                <Image
                  unoptimized
                  width={480}
                  height={320}
                  src={restaurant.entrancePhoto.value}
                  alt={placeName(locale, restaurant.id, restaurant.name) + " · " + t(locale, "photo")}
                />
                <time>
                  {source?.sources
                    .find((s) => s.id === restaurant.entrancePhoto?.sourceId)
                    ?.checkedAt.slice(0, 10)}
                </time>
              </figure>
            ) : (
              <p>
                {t(locale, "photo")} · {t(locale, "unknown")}
              </p>
            )}
            <p>
              {t(locale, "road")} ·{" "}
              {restaurant.mainRoad?.value ?? t(locale, "unknown")}
            </p>
            {restaurant.coordinates && (
              <a
                className={styles.buttonLink}
                target="_blank"
                rel="noreferrer"
                href={`https://www.google.com/maps/dir/?api=1&destination=${restaurant.coordinates.join(",")}`}
              >
                {t(locale, "map")}
              </a>
            )}
            {!restaurant.coordinates && source?.kind === "fixture" && (
              <a
                className={styles.buttonLink}
                target="_blank"
                rel="noreferrer"
                href="https://map.naver.com/p/search/성수역"
              >
                {t(locale, "areaMap")}
              </a>
            )}
            <p>
              {t(locale, "entranceQuestion")}
            </p>
            {locale !== "ko" && (
              <details>
                <summary>{t(locale, "phrase")}</summary>
                <strong lang="ko">{t("ko", "entranceQuestion")}</strong>
              </details>
            )}
          </>
        )}
      </details>
      {children}
    </article>
  );
}
