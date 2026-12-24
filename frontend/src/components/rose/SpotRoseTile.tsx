import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ForecastHour } from "../../lib/api";
import type { NormalizedForecastHour } from "../../lib/forecastNormalization";
import { useOptionalUnits } from "../../context/PrefsContext";
import { formatWave, formatWind } from "../../lib/units";
import { directionName } from "../../lib/spotConditionHints";
import {
  ROSE_CENTER, ROSE_SIZE, ringRadius, roseBars, roseReading,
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

/** The compass wreath (design 8, 2026-12-24): one circle just outside the
 *  30 kn reach, a tick every 5°, longer ones at 30° and the cardinal points;
 *  north carries its letter instead of a tick. */
const WREATH_R = ringRadius(30) + 7;
const WREATH_TICKS = (() => {
  let minor = "";
  let major = "";
  for (let deg = 5; deg < 360; deg += 5) {
    const cardinal = deg % 90 === 0;
    const len = cardinal ? 15 : deg % 30 === 0 ? 10 : 6;
    const a = (deg * Math.PI) / 180;
    const [x0, y0] = [ROSE_CENTER + WREATH_R * Math.sin(a), ROSE_CENTER - WREATH_R * Math.cos(a)];
    const [x1, y1] = [ROSE_CENTER + (WREATH_R + len) * Math.sin(a), ROSE_CENTER - (WREATH_R + len) * Math.cos(a)];
    const d = `M${x0.toFixed(1)} ${y0.toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}`;
    if (cardinal) major += d;
    else minor += d;
  }
  return { minor, major };
})();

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
 * pale wind bars readable on pale water — in light mode only: on the dark
 * page the same veil turned the sand ground into a dark khaki (2026-12-20).
 *
 * Since 2026-12-24 (user decision, canvas "Karte & Windrose", variant A with
 * design 8): the tile is a flat 2:1 strip at every width, the rose 84 % of
 * its height in the middle, so the facilities under it always have room.
 * The rose is a compass wreath — degree ticks round the 30 kn reach, only N
 * named — instead of rings with figures; the map stands back at zoom 14.
 *
 * Renders nothing without a wind reading: an empty rose would claim calm.
 */
export default function SpotRoseTile({
  coords,
  hours,
  dayHours = [],
  className = "",
}: {
  coords: [number, number];
  /** The hour now first; later hours (optional) let the rose show a turn. */
  hours: ForecastHour[];
  /** Today's hours for the second page; empty hides it. */
  dayHours?: NormalizedForecastHour[];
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
  const mapHref = windMapHref([lng, lat], SPOT_FOCUS_ZOOM, { toggle: false });
  const linkFocus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent";
  const chevron = "absolute top-[calc(50%+10px)] z-10 grid h-11 w-9 place-items-center text-ink transition-opacity hover:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink";

  return (
    <div className={`relative min-w-0 ${className}`}>
      <div className="min-w-0">
      <div className="relative">
      <div
        ref={scrollerRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          const next = el.clientWidth ? Math.round(el.scrollLeft / el.clientWidth) : 0;
          if (next !== page) setPage(next);
        }}
        className={`flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
      >
        <Link
          to={mapHref}
          aria-label={`${roseSummary(reading, units.wind, units.wave, t)} – ${t("spot.rose.openMap")}`}
          className={`group block h-full w-full min-w-0 shrink-0 snap-start rounded-card ${linkFocus}`}
        >
          <span ref={frameRef} className="swd-rose-map relative block aspect-[2/1] w-full overflow-hidden rounded-card bg-tile">
          {showMap && (
            <Suspense fallback={null}>
              <RoseMapGround lat={lat} lng={lng} />
            </Suspense>
          )}
          <span aria-hidden className="absolute inset-0 bg-[var(--sw-page)] opacity-[0.15] dark:hidden" />
          <span aria-hidden className="absolute inset-0 flex items-center justify-center">
          <svg
            viewBox={`0 0 ${ROSE_SIZE} ${ROSE_SIZE}`}
            className="aspect-square h-[84%] w-auto overflow-visible"
          >
            <circle cx={ROSE_CENTER} cy={ROSE_CENTER} r={WREATH_R} fill="none" className="stroke-[var(--sw-rose-ring)]" strokeWidth={1.5} />
            <path d={WREATH_TICKS.minor} fill="none" className="stroke-[var(--sw-rose-tick)]" strokeWidth={1.4} />
            <path d={WREATH_TICKS.major} fill="none" className="stroke-[var(--sw-rose-tick)]" strokeWidth={2.4} />
            {bars.map((bar, index) => (
              <path
                key={`${bar.kind}-${index}`}
                d={bar.d}
                className={`${BAR_CLASS[bar.kind]} ${bar.kind === "gust" || bar.kind === "wind" ? "stroke-[var(--sw-rose-wave)] [stroke-opacity:0.6]" : ""}`}
                strokeWidth={1}
              />
            ))}
            <text x={ROSE_CENTER} y={ROSE_CENTER - WREATH_R - 8} textAnchor="middle" fontSize={26} fontWeight={700} className="fill-[var(--sw-rose-label)]">
              {t("spot.rose.north")}
            </text>
            <circle cx={ROSE_CENTER} cy={ROSE_CENTER} r={6} className="fill-[var(--sw-page)] stroke-[var(--sw-rose-wave)]" strokeWidth={3} />
          </svg>
          </span>
          {pages > 1 && <PageName>{t("spot.rose.pageNow")}</PageName>}
          <CornerArrow className="absolute right-3.5 top-3.5" />
        </span>
        </Link>
        {hasDay && (
          <Link
            to={mapHref}
            aria-label={`${t("spot.rose.dayTitle")}: ${t("spot.rose.dayMain", { count: day.count, total: day.total, direction: day.direction })} – ${t("spot.rose.openMap")}`}
            className={`group relative flex aspect-[2/1] w-full min-w-0 shrink-0 snap-start flex-col rounded-card bg-tile px-10 py-3 ${linkFocus}`}
          >
            <PageName>{t("spot.rose.pageDay")}</PageName>
            <CornerArrow className="absolute right-3.5 top-3.5" />
            <span className="flex min-h-0 flex-1 items-center justify-center overflow-hidden">
              <DayDirectionRose hours={dayHours} className="aspect-square h-full w-auto" />
            </span>
          </Link>
        )}
      </div>
      {/* Bare chevrons on the tile's edges (siblings of the links, never
          inside them): the one that leads somewhere shows. Just under the
          rose's east–west axis, so they never sit on the E or W. */}
      {pages > 1 && page === 0 && (
        <button type="button" onClick={() => goTo(1)} aria-label={t("spot.rose.toDay")} className={`swd-rose-map ${chevron} right-0`}>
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
          <span aria-hidden className="swd-rose-map flex flex-wrap items-center gap-x-3.5 gap-y-1 text-micro leading-snug text-muted">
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

