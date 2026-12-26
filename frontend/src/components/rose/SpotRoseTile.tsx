import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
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
import { useMapTheme } from "../../lib/mapTheme";

const RoseMapGround = lazy(() => import("./RoseMapGround"));

/** Bar colours: light wind, lighter gust, dark waves (the swell darkest).
 *  Since 2026-12-25 the bars are see-through and end in a thicker, darker
 *  rim, so the map shows through and each bar's reach still reads. */
const BAR_CLASS: Record<RoseBarKind, string> = {
  gust: "fill-[var(--sw-rose-gust)] [fill-opacity:0.55]",
  wind: "fill-[var(--sw-rose-wind)] [fill-opacity:0.55]",
  swell: "fill-[var(--sw-rose-wave)] [fill-opacity:0.5]",
  sea: "fill-[var(--sw-rose-wave)] [fill-opacity:0.35]",
};
const RIM_CLASS: Record<RoseBarKind, string> = {
  gust: "stroke-[var(--sw-rose-gust-rim)]",
  wind: "stroke-[var(--sw-rose-wind-rim)]",
  swell: "stroke-[var(--sw-rose-wave-rim)]",
  sea: "stroke-[var(--sw-rose-wave-rim)] [stroke-opacity:0.7]",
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
 * pale wind bars readable on pale water — in light mode only: on the dark
 * page the same veil turned the sand ground into a dark khaki (2026-12-20).
 *
 * Since 2026-12-26 the tile is a fixed 3:2 map at zoom 14.5 on phones and
 * desktop; only the rose on it swipes between "Jetzt" and "Tagesverlauf",
 * so both pages stand on the spot. Desktop sizes it to the column's leftover
 * height (measured) and centres it in the space between the profile above
 * and the facilities below.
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
  /** Desktop: take the height the column leaves and size the square tile
   *  (map and rose alike) to it, the legend under it. */
  fill?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const units = useOptionalUnits();
  const reading = useMemo(() => roseReading(hours), [hours]);
  const day = useMemo(() => dayDirections(dayHours).summary, [dayHours]);
  const frameRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const [showMap, setShowMap] = useState(false);
  const fillRef = useRef<HTMLDivElement>(null);
  // The rose's inks follow the map under it, not the page (2026-12-25).
  const mapTheme = useMapTheme();
  const squareRef = useRef<HTMLDivElement>(null);
  const side = useFillSide(fill && Boolean(reading), fillRef, squareRef);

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
    <div ref={fillRef} className={`relative min-w-0 ${className}`}>
      {/* Desktop fill: the tile (with its legend) hangs absolutely in the
          slot, so its own size never feeds back into the column's height. */}
      <div
        ref={squareRef}
        className={`min-w-0 ${fill ? "lg:absolute lg:inset-0 lg:m-auto lg:h-fit" : ""}`}
        style={fill && side ? { width: side } : undefined}
      >
      {/* One fixed 3:2 map (2026-12-26): only the rose on it swipes — "Jetzt"
          and "Tagesverlauf" both stand on the spot's map. */}
      <div ref={frameRef} data-map-theme={mapTheme} className="swd-rose-map swd-rose-frame relative aspect-[3/2] w-full overflow-hidden rounded-card bg-tile">
        {showMap && (
          <Suspense fallback={null}>
            <RoseMapGround lat={lat} lng={lng} />
          </Suspense>
        )}
        {mapTheme === "light" && <span aria-hidden className="absolute inset-0 bg-[var(--sw-page)] opacity-40" />}
        <div
          ref={scrollerRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            const next = el.clientWidth ? Math.round(el.scrollLeft / el.clientWidth) : 0;
            if (next !== page) setPage(next);
          }}
          className="absolute inset-0 flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <Link
            to={mapHref}
            aria-label={`${roseSummary(reading, units.wind, units.wave, t)} – ${t("spot.rose.openMap")}`}
            className={`group flex h-full w-full min-w-0 shrink-0 snap-start items-center justify-center rounded-card ${linkFocus}`}
          >
            <svg
              aria-hidden
              viewBox={`0 0 ${ROSE_SIZE} ${ROSE_SIZE}`}
              className="aspect-square h-full w-auto"
            >
              <g fill="none" className="stroke-[var(--sw-rose-ring)]" strokeWidth={1}>
                {ROSE_RINGS_KN.map((kn) => <circle key={kn} cx={ROSE_CENTER} cy={ROSE_CENTER} r={ringRadius(kn)} />)}
                <line x1={ROSE_CENTER} y1={30} x2={ROSE_CENTER} y2={ROSE_SIZE - 30} />
                <line x1={30} y1={ROSE_CENTER} x2={ROSE_SIZE - 30} y2={ROSE_CENTER} />
              </g>
              {bars.map((bar, index) => <path key={`${bar.kind}-${index}`} d={bar.d} className={BAR_CLASS[bar.kind]} />)}
              <g fill="none" strokeWidth={4} strokeLinecap="butt">
                {bars.map((bar, index) => <path key={`rim-${bar.kind}-${index}`} d={bar.rim} className={RIM_CLASS[bar.kind]} />)}
              </g>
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
          </Link>
          {hasDay && (
            <Link
              to={mapHref}
              aria-label={`${t("spot.rose.dayTitle")}: ${t("spot.rose.dayMain", { count: day.count, total: day.total, direction: day.direction })} – ${t("spot.rose.openMap")}`}
              className={`group flex h-full w-full min-w-0 shrink-0 snap-start items-center justify-center rounded-card py-[6%] ${linkFocus}`}
            >
              <DayDirectionRose hours={dayHours} className="aspect-square h-full w-auto" />
            </Link>
          )}
        </div>
        {/* Name and ↗ stay put while the rose swipes; taps fall through to
            the page's link under them. */}
        {pages > 1 && <PageName>{t(page === 0 ? "spot.rose.pageNow" : "spot.rose.pageDay")}</PageName>}
        <CornerArrow className="pointer-events-none absolute right-3.5 top-3.5" />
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
          <span aria-hidden data-map-theme={mapTheme} className="swd-rose-map flex flex-wrap items-center gap-x-3.5 gap-y-1 text-micro leading-snug text-muted">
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

/**
 * Desktop fill (2026-12-20, 3:2 since 2026-12-26): the tile's width is the
 * slot's width or 1.5 × its height less the legend, whichever is smaller. Measured,
 * because CSS container units read 0 for this flex slot. Below `lg` the tile
 * stays a full-width square (no side).
 */
function useFillSide(
  active: boolean,
  slotRef: RefObject<HTMLDivElement | null>,
  squareRef: RefObject<HTMLDivElement | null>,
): number | undefined {
  const [side, setSide] = useState<number>();
  useLayoutEffect(() => {
    const slot = slotRef.current;
    const square = squareRef.current;
    if (!active || !slot || !square || typeof ResizeObserver === "undefined") return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const measure = () => {
      if (!desktop.matches) {
        setSide(undefined);
        return;
      }
      // Everything in the square box below the tile itself is the legend.
      const tile = square.firstElementChild as HTMLElement | null;
      const legend = square.offsetHeight - (tile?.offsetHeight ?? 0);
      const next = Math.floor(Math.min(slot.clientWidth, (slot.clientHeight - legend) * 1.5));
      setSide(next > 0 ? next : undefined);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    desktop.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      desktop.removeEventListener("change", measure);
    };
  }, [active, slotRef, squareRef]);
  return side;
}

/** The page's name, top left in the tile, opposite the ↗. */
function PageName({ children }: { children: string }) {
  return (
    <span aria-hidden className="pointer-events-none absolute left-3.5 top-3.5 text-micro font-medium uppercase leading-[18px] tracking-caps text-ink-soft">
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

