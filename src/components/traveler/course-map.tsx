/// <reference types="kakao.maps.d.ts" />
"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { seongsuJamsil as course } from "../../../data/seoul/published/seongsu-jamsil";
import { placeName } from "@/lib/place-name";
import { translate, type Locale } from "./labels";
import styles from "./traveler.module.css";

const appKey = process.env.NEXT_PUBLIC_KAKAO_MAP_KEY;

export function CourseMap({ locale }: { locale: Locale }) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = container.current;
    if (!ready || !element) return;
    const points = course.stops.map(stop => new kakao.maps.LatLng(stop.latitude, stop.longitude));
    const bounds = new kakao.maps.LatLngBounds();
    points.forEach(point => bounds.extend(point));
    const map = new kakao.maps.Map(element, { center: points[0], level: 7 });
    map.setZoomable(false);
    map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
    const overlays = points.map((position, index) => {
      const stop = course.stops[index];
      const pin = document.createElement("a");
      pin.className = styles.mapPin;
      pin.textContent = String(index + 1);
      pin.href = "https://place.map.kakao.com/" + stop.kakaoId;
      pin.target = "_blank";
      pin.rel = "noreferrer";
      pin.title = (index + 1) + ". " + placeName(locale, stop.placeId, stop.name);
      pin.setAttribute("aria-label", pin.title);
      return new kakao.maps.CustomOverlay({ map, position, content: pin, clickable: true });
    });
    const fit = () => {
      if (!element.clientWidth) return;
      map.relayout();
      map.setBounds(bounds, 28, 45, 28, 28);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => {
      observer.disconnect();
      overlays.forEach(pin => pin.setMap(null));
      element.replaceChildren();
    };
  }, [locale, ready]);

  return (
    <section aria-label={translate(locale, "courseMap")} className={styles.mapSection}>
      {appKey && !failed ? <>
        <Script src={"https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=" + encodeURIComponent(appKey)}
          onReady={() => {
            if (typeof kakao === "undefined" || !kakao.maps) setFailed(true);
            else kakao.maps.load(() => setReady(true));
          }}
          onError={() => setFailed(true)} />
        <div ref={container} className={styles.courseMap} aria-busy={!ready} />
      </> : <p>{translate(locale, "mapFallback")}</p>}
    </section>
  );
}
