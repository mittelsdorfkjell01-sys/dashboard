import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ForecastHour } from "../../lib/api";
import type { NormalizedForecastHour } from "../../lib/forecastNormalization";
import { useOptionalUnits } from "../../context/PrefsContext";
import { formatWave, formatWind, windValue } from "../../lib/units";
import { directionName } from "../../lib/spotConditionHints";
import {
  ROSE_CENTER, ROSE_RINGS_KN, ROSE_SIZE, ringRadius, roseBars, roseReading,
  type RoseBarKind, type RoseReading,
} from "../../lib/spotRose";
import { ChevronLeftIcon, ChevronRightIcon } from "../../lib/icons";
import DayDirectionRose, { dayDirections } from "./DayDirectionRose";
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
 * the rose over it, a three-word legend under it; the whole first page opens
 * the weather map at the spot. Since 2026-12-18 the wind bars carry their
 * a second page shows today's wind directions as a classic day rose.
 *
 * Since 2026-12-19 (second round): the page's name ("Jetzt" / "Tagesverlauf")
 * sits top left in the tile, the ↗ to the weather map top right on BOTH
 * pages (both pages are the link), and two bare chevrons — glyphs, no disc —
 * on the left and right edge flip the pages (swiping still works). No wind
 * figures on the rose any more: the bars and rings say it, the link's name
 * carries the numbers. A light veil of the page tone over the map keeps the
 * pale wind bars readable on pale water.
 *
 * Renders nothing without a wind reading: an empty rose would claim calm.
 */
export default function SpotRoseTile({
  coords,
  hours,
  dayHours = [],
  fill = false,
  className = "",
}: {
  coords: [number, number];
  /** The hour now first; later hours (optional) let the rose show a turn. */
  hours: ForecastHour[];
  /** Today's hours for the second page; empty hides it. */
  dayHours?: NormalizedForecastHour[];
  /** Desktop: fill the height the column gives instead of a square; the map
   *  runs on around the rose, which stays square in the middle. */
  fill?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const units = useOptionalUnits();
  const reading = useMemo(() => roseReading(hours), [hours]);
  const day = useMemo(() => dayDirections(dayHours).summary, [dayHours]);
  const frameRef = useRef<HTMLSpanElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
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
  const hasDay = day.total > 0;
  const pages = hasDay ? 2 : 1;
  const goTo = (next: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({ left: next * scroller.clientWidth, behavior: reduce ? "auto" : "smooth" });
  };
  const hasGust = bars.some((bar) => bar.kind === "gust");
  const hasWaves = reading.waves.length > 0;
  const compass = [
    { label: t("spot.rose.north"), x: ROSE_CENTER, y: 20 },
    { label: t("spot.rose.east"), x: ROSE_SIZE - 14, y: ROSE_CENTER + 4 },
    { label: t("spot.rose.south"), x: ROSE_CENTER, y: ROSE_SIZE - 8 },
    { label: t("spot.rose.west"), x: 14, y: ROSE_CENTER + 4 },
  ];
  const mapHref = windMapHref([lng, lat], SPOT_FOCUS_ZOOM, { toggle: false });
  const linkFocus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent";
  const chevron = "absolute top-[calc(50%+10px)] z-10 grid h-11 w-9 place-items-center text-ink transition-opacity hover:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink";

  return (
    <div className={`relative min-w-0 ${fill ? "lg:flex lg:flex-col" : ""} ${className}`}>
      <div className={`relative ${fill ? "lg:flex lg:min-h-0 lg:flex-1 lg:flex-col" : ""}`}>
      <div
        ref={scrollerRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          const next = el.clientWidth ? Math.round(el.scrollLeft / el.clientWidth) : 0;
          if (next !== page) setPage(next);
        }}
        className={`flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${fill ? "lg:min-h-0 lg:flex-1" : ""}`}
      >
        <Link
          to={mapHref}
          aria-label={`${roseSummary(reading, units.wind, units.wave, t)} – ${t("spot.rose.openMap")}`}
          className={`group block h-full w-full min-w-0 shrink-0 snap-start rounded-card ${fill ? "lg:flex lg:flex-col" : ""} ${linkFocus}`}
        >
          <span ref={frameRef} className={`relative block aspect-square w-full overflow-hidden rounded-card bg-tile ${fill ? "lg:aspect-auto lg:min-h-0 lg:flex-1" : ""}`}>
          {showMap && (
            <Suspense fallback={null}>
              <RoseMapGround lat={lat} lng={lng} />
            </Suspense>
          )}
          <span aria-hidden className="absolute inset-0 bg-[var(--sw-page)] opacity-40" />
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
            {bars.map((bar, index) => (
              <path
                key={`${bar.kind}-${index}`}
                d={bar.d}
                className={`${BAR_CLASS[bar.kind]} ${bar.kind === "gust" || bar.kind === "wind" ? "stroke-[var(--sw-rose-wave)] [stroke-opacity:0.45]" : ""}`}
                strokeWidth={1}
              />
            ))}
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
          {pages > 1 && <PageName>{t("spot.rose.pageNow")}</PageName>}
          <CornerArrow className="absolute right-3.5 top-3.5" />
        </span>
        </Link>
        {hasDay && (
          <Link
            to={mapHref}
            aria-label={`${t("spot.rose.dayTitle")}: ${t("spot.rose.dayMain", { count: day.count, total: day.total, direction: day.direction })} – ${t("spot.rose.openMap")}`}
            className={`group relative flex w-full min-w-0 shrink-0 snap-start flex-col rounded-card bg-tile px-10 pb-4 pt-10 ${linkFocus}`}
          >
            <PageName>{t("spot.rose.pageDay")}</PageName>
            <CornerArrow className="absolute right-3.5 top-3.5" />
            <span className="flex min-h-0 flex-1 items-center justify-center">
              <DayDirectionRose hours={dayHours} className="h-full max-h-[22rem] w-full max-w-[22rem]" />
            </span>
          </Link>
        )}
      </div>
      {/* Bare chevrons on the tile's edges (siblings of the links, never
          inside them): the one that leads somewhere shows. Just under the
          rose's east–west axis, so they never sit on the E or W. */}
      {pages > 1 && page === 0 && (
        <button type="button" onClick={() => goTo(1)} aria-label={t("spot.rose.toDay")} className={`${chevron} right-0`}>
          <ChevronRightIcon width={22} height={22} aria-hidden />
        </button>
      )}
      {pages > 1 && page === 1 && (
        <button type="button" onClick={() => goTo(0)} aria-label={t("spot.rose.toNow")} className={`${chevron} left-0`}>
          <ChevronLeftIcon width={22} height={22} aria-hidden />
        </button>
      )}
      </div>
      <div className="mt-2 flex shrink-0 items-center gap-3">
        {page === 0 ? (
          <span aria-hidden className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-micro leading-snug text-muted">
            <LegendSwatch className="bg-[var(--sw-rose-wind)]" label={t("spot.rose.wind")} />
            {hasGust && <LegendSwatch className="bg-[var(--sw-rose-gust)]" label={t("spot.rose.gust")} />}
            {hasWaves && <LegendSwatch className="bg-[var(--sw-rose-wave)]" label={t("spot.rose.waves")} />}
          </span>
        ) : (
          <span className="text-micro leading-snug text-muted">
            {t("spot.rose.dayMain", { count: day.count, total: day.total, direction: day.direction })}
          </span>
        )}
      </div>
    </div>
  );
}

/** The page's name, top left in the tile, opposite the ↗. */
function PageName({ children }: { children: string }) {
  return (
    <span aria-hidden className="absolute left-3.5 top-3.5 text-micro font-medium uppercase leading-[18px] tracking-caps text-ink-soft">
      {children}
    </span>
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

