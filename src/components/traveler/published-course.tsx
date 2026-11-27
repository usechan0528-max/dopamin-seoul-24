import { seongsuJamsil as course } from "../../../data/seoul/published/seongsu-jamsil";
import { seongsuConnection } from "../../../data/seoul/published/seongsu-connection";
import { placeName } from "@/lib/place-name";
import type { PlanRequest, PlanResult } from "@/types/itinerary";
import { translate, type Label, type Locale } from "./labels";
import styles from "./traveler.module.css";
import { CourseMap } from "./course-map";
import { loadJamsilLastTrain } from "@/services/jamsil-last-train";
import { NightEntrances } from "./night-entrances";

export function PublishedCourse({ locale, request, evidence, serviceDate, expanded = false }: {
  locale: Locale; expanded?: boolean; serviceDate?: string; request?: PlanRequest; evidence?: PlanResult["courseEvidence"];
}) {
  if (request && (request.startPlaceId !== course.startPlaceId || request.destinationId !== course.destinationId))
    return null;
  const t = (key: Label) => translate(locale, key);
  const transit = evidence?.transit ?? (serviceDate ? loadJamsilLastTrain(serviceDate) : request ? undefined : seongsuConnection);
  return (
    <details key={request ? "matched" : "browse"} open={request || expanded ? true : undefined}
      className={styles.pastVisits} data-testid="seongsu-jamsil">
      <summary>{t("nightCourse")}</summary>
      <CourseMap locale={locale} />
      <ol className={styles.courseStops}>
        {course.stops.map((stop, index) => {
          return (
            <li key={stop.kakaoId}>
              <span className={styles.stopNumber} aria-hidden="true">{index + 1}</span>
              <a href={`https://place.map.kakao.com/${stop.kakaoId}`} target="_blank" rel="noreferrer">
                <strong>{placeName(locale, stop.placeId, stop.name)}</strong> ↗
              </a>
              <p>{t(stop.detail)}</p>
              <p className={styles.stopAddress}>{locale === "ko" ? stop.address : stop.addressTranslations[locale]}</p>
              {evidence && stop.placeId === course.stops[0].placeId && (
                <p>{t("orderDeadline")} {evidence.lastOrder ?? t("unknownTime")} · {t("exitDeadline")} {evidence.exitBy ?? t("unknownTime")}</p>
              )}
              {transit && stop.detail === "boardStop" && (
                <p data-testid="dated-transit">
                  <time dateTime={transit.serviceDate}>{transit.serviceDate}</time>
                  {" · "}<a href={transit.source.reference}>{t("lastThroughTrain")}</a> {transit.status === "connection"
                    ? <>{transit.connection.first.departure} → {t("changeAtSeongsu")} {transit.connection.first.arrival}/{transit.connection.onward.departure} → {transit.connection.onward.arrival}
                        <br />{t("saferDeparture")} {transit.connection.earlier.departure}</>
                    : transit.trip
                    ? [transit.trip.departureAt, transit.trip.arrivalAt].map(time => time.slice(0, 16).replace("T", " ")).join(" → ")
                    : t("unknownTime")}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <NightEntrances locale={locale} />
      <p>{t("courseChecked")} <time dateTime={course.checkedOn}>{course.checkedOn}</time></p>
    </details>
  );
}
