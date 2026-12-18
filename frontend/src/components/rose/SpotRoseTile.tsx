import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ForecastHour } from "../../lib/api";
import { useOptionalUnits } from "../../context/PrefsContext";
import { formatWave, formatWind, windValue } from "../../lib/units";
import { directionName } from "../../lib/spotConditionHints";
import {
  ROSE_CENTER, ROSE_RINGS_KN, ROSE_SIZE, ringRadius, roseBars, roseReading,
  type RoseBarKind, type RoseReading,
} from "../../lib/spotRose";
import { windMapHref } from "../../weather-map/fieldUrlState";
import { SPOT_FOCUS_ZOOM } from "../../weather-map/camera";
import CornerArrow from "./CornerArrow";

const RoseMapGround = lazy(() => import("./RoseMapGround"));

/** Bar colours: light wind, lighter gust, dark waves (the swell darkest). */
const BAR_CLASS: Record<RoseBarKind, string> = {
  gust: "fill-[var(--sw-rose-gust)]",
  wind: "fill-[var(--sw-rose-wind)]",
  swell: "fill-[var(--sw-rose-wave)]",
  sea: "fill-[var(--sw-rose-wave)] opacity-70",
};

/**
 * "Wind & Wellen jetzt" as one tile (2026-12-17): a fixed map of the spot,
 * the rose over it, a three-word legend under it. No caption, no animation,
 * no arrows on the map — only the thin corner arrow says the tile leads on;
 * the whole tile opens the weather map at the spot.
 *
 * Renders nothing without a wind reading: an empty rose would claim calm.
 */
export default function SpotRoseTile({
  coords,
  hours,
  fill = false,
  className = "",
}: {
  coords: [number, number];
  /** The hour now first; later hours (optional) let the rose show a turn. */
  hours: ForecastHour[];
  /** Desktop: fill the height the column gives instead of a square; the map
   *  runs on around the rose, which stays square in the middle. */
  fill?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const units = useOptionalUnits();
  const reading = useMemo(() => roseReading(hours), [hours]);
  const frameRef = useRef<HTMLSpanElement>(null);
  const [showMap, setShowMap] = useState(false);

  // The map ground loads when the tile comes near the screen, like Lage.
  useEffect(() => {
    if (showMap || !reading) return;
    const frame = frameRef.current;
    if (!frame || typeof IntersectionObserver === "undefined") {
      setShowMap(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setShowMap(true);
      observer.disconnect();
    }, { rootMargin: "400px 0px" });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [reading, showMap]);

  if (!reading) return null;
  const [lat, lng] = coords;
  const bars = roseBars(reading);
  const hasGust = bars.some((bar) => bar.kind === "gust");
  const hasWaves = reading.waves.length > 0;
  const compass = [
    { label: t("spot.rose.north"), x: ROSE_CENTER, y: 20 },
    { label: t("spot.rose.east"), x: ROSE_SIZE - 14, y: ROSE_CENTER + 4 },
    { label: t("spot.rose.south"), x: ROSE_CENTER, y: ROSE_SIZE - 8 },
    { label: t("spot.rose.west"), x: 14, y: ROSE_CENTER + 4 },
  ];

  return (
    <Link
      to={windMapHref([lng, lat], SPOT_FOCUS_ZOOM, { toggle: false })}
      aria-label={`${roseSummary(reading, units.wind, units.wave, t)} – ${t("spot.rose.openMap")}`}
      className={`group block min-w-0 rounded-card ${fill ? "lg:flex lg:flex-col" : ""} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${className}`}
    >
      <span ref={frameRef} className={`relative block aspect-square w-full overflow-hidden rounded-card bg-tile ${fill ? "lg:aspect-auto lg:min-h-[13rem] lg:flex-1" : ""}`}>
        {showMap && (
          <Suspense fallback={null}>
            <RoseMapGround lat={lat} lng={lng} />
          </Suspense>
        )}
        <svg
          aria-hidden
          viewBox={`0 0 ${ROSE_SIZE} ${ROSE_SIZE}`}
          className="absolute inset-0 h-full w-full"
        >
          <g fill="none" className="stroke-[var(--sw-rose-ring)]" strokeWidth={1}>
            {ROSE_RINGS_KN.map((kn) => <circle key={kn} cx={ROSE_CENTER} cy={ROSE_CENTER} r={ringRadius(kn)} />)}
            <line x1={ROSE_CENTER} y1={30} x2={ROSE_CENTER} y2={ROSE_SIZE - 30} />
            <line x1={30} y1={ROSE_CENTER} x2={ROSE_SIZE - 30} y2={ROSE_CENTER} />
          </g>
          {bars.map((bar, index) => <path key={`${bar.kind}-${index}`} d={bar.d} className={BAR_CLASS[bar.kind]} />)}
          <g className="fill-[var(--sw-rose-label)] font-figures" fontSize={10}>
            {ROSE_RINGS_KN.map((kn) => (
              <text key={kn} x={ROSE_CENTER + ringRadius(kn) - 14} y={ROSE_CENTER - 4}>{windValue(kn, units.wind)}</text>
            ))}
          </g>
          <g className="fill-[var(--sw-rose-label)]" fontSize={11} fontWeight={700} textAnchor="middle">
            {compass.map((c) => <text key={c.label} x={c.x} y={c.y}>{c.label}</text>)}
          </g>
          <circle cx={ROSE_CENTER} cy={ROSE_CENTER} r={6} className="fill-[var(--sw-page)] stroke-[var(--sw-rose-wave)]" strokeWidth={3} />
        </svg>
        <CornerArrow className="absolute right-3.5 top-3.5" />
      </span>
      <span aria-hidden className="mt-2 flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-1 text-micro leading-snug text-muted">
        <LegendSwatch className="bg-[var(--sw-rose-wind)]" label={t("spot.rose.wind")} />
        {hasGust && <LegendSwatch className="bg-[var(--sw-rose-gust)]" label={t("spot.rose.gust")} />}
        {hasWaves && <LegendSwatch className="bg-[var(--sw-rose-wave)]" label={t("spot.rose.waves")} />}
      </span>
    </Link>
  );
}

function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-[2px] ${className}`} />
      {label}
    </span>
  );
}

/** The rose in words, for screen readers and the link's name. */
function roseSummary(
  reading: RoseReading,
  windUnit: Parameters<typeof formatWind>[1],
  waveUnit: Parameters<typeof formatWave>[1],
  t: TFunction,
): string {
  const parts: string[] = reading.winds.map((wind, index) => t(index === 0 ? "spot.rose.windNow" : "spot.rose.windTurn", {
    speed: formatWind(wind.kn, windUnit),
    gust: wind.gustKn != null ? formatWind(wind.gustKn, windUnit) : "—",
    from: directionName(wind.fromDeg),
  }));
  for (const wave of reading.waves) {
    const values = { height: formatWave(wave.heightM, waveUnit), from: directionName(wave.fromDeg) };
    parts.push(wave.kind === "swell" ? t("spot.rose.swell", values) : t("spot.rose.sea", values));
  }
  return parts.join(", ");
}

