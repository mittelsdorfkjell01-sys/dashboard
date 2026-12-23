import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "../lib/icons";
import { windValue, waveValue, type WaveUnit, type WindUnit } from "../lib/units";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { windColor } from "../lib/windScale";
import { CALM_KN } from "./ArrowLayer";
import { t } from "i18next";
import { intlLocale } from "../lib/i18n/locale";

const weekday = (at: number) => new Intl.DateTimeFormat(intlLocale(), { weekday: "short" }).format(new Date(at)).replace(".", "");
const dayDate = (at: number) => new Intl.DateTimeFormat(intlLocale(), { day: "2-digit", month: "2-digit" }).format(new Date(at));
const two = (hour: number) => String(hour).padStart(2, "0");

export function timeLabel(at: number): string {
  return `${weekday(at)} ${new Intl.DateTimeFormat(intlLocale(), { hour: "2-digit", minute: "2-digit" }).format(new Date(at))}`;
}

/** One hour of the selected place's forecast, as the strip draws it. */
export interface TileHour {
  wind?: number | null;
  gust?: number | null;
  windFrom?: number | null;
  wave?: number | null;
  period?: number | null;
  waveFrom?: number | null;
}

/* ------------------------------------------------------------------------
 * Geometry of the forecast strip (G03 "Nur Balken", H04/H06, 2026-12-22):
 * one bar per hour with its value inside, the gust as a cap on a thin stem
 * with its number above, the direction underneath, the hour at the foot. On
 * a phone one column stands for three hours, narrower and with thinner bars.
 * Readings are drawn as on the Daten tab's meteogram (2026-12-22, "wie beim
 * Forecast"): the same wind-scale colours, bars scaled to the strongest
 * reading of the forecast, arrows pointing where wind and sea COME FROM,
 * waves as slate bars with the height above.
 * ---------------------------------------------------------------------- */
const CHART_H = 168;
const BARE_H = 52;
const BASE_Y = 128;
const ARROW_Y = 144;
const HOUR_Y = 163;
const BARE_HOUR_Y = 46;
const DAY_GAP = 16;
const WIND_BASE = 15;
// The top gust figure must clear the head row (Jetzt, link, close: 28 px).
const WIND_SPAN = 70;
const WAVE_BASE = 8;
const WAVE_SPAN = 80;
/** The fixed reading line sits this far in from the left: a little past,
 *  much future. */
const ANCHOR = { desk: 0.16, phone: 0.17 };
const LAYOUT = {
  desk: { col: 25, bar: 22, font: 10, radius: 5, step: 1 },
  phone: { col: 18, bar: 12, font: 9, radius: 4, step: 3 },
} as const;
type Layout = (typeof LAYOUT)[keyof typeof LAYOUT];
/** The chosen hour's label (orange in the H06 board). */
const PICK = "#F06F4F";

/** The stem between bar and gust cap: the cap's colour, lighter. */
function fade(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

interface Column { at: number; x: number; hour: number; day: number }
interface Day { at: number; x: number; end: number; first: number }

/** Where every column and day sits along the strip (CSS px from its start). */
function buildColumns(hours: number[], layout: Layout) {
  const columns: Column[] = [];
  const days: Day[] = [];
  let x = 0;
  let lastDate = "";
  for (const at of hours) {
    const date = new Date(at);
    const hour = date.getHours();
    if (layout.step > 1 && hour % layout.step !== 0) continue;
    const key = date.toDateString();
    if (key !== lastDate) {
      if (columns.length) x += DAY_GAP;
      days.push({ at, x, end: x, first: columns.length });
      lastDate = key;
    }
    columns.push({ at, x, hour, day: days.length - 1 });
    days[days.length - 1].end = x + layout.col;
    x += layout.col;
  }
  return { columns, days, width: x };
}

/** Scroll offset that puts the instant `at` under the reading line. */
function offsetOf(columns: Column[], at: number): number {
  if (!columns.length) return 0;
  if (at <= columns[0].at) return columns[0].x;
  for (let k = 0; k < columns.length - 1; k += 1) {
    const a = columns[k];
    const b = columns[k + 1];
    if (at < b.at) return a.x + ((at - a.at) / (b.at - a.at)) * (b.x - a.x);
  }
  return columns[columns.length - 1].x;
}

/** The instant under the reading line at a scroll offset. */
function instantAt(columns: Column[], offset: number): number {
  if (!columns.length) return 0;
  if (offset <= columns[0].x) return columns[0].at;
  for (let k = 0; k < columns.length - 1; k += 1) {
    const a = columns[k];
    const b = columns[k + 1];
    if (offset < b.x) return a.at + ((offset - a.x) / (b.x - a.x)) * (b.at - a.at);
  }
  return columns[columns.length - 1].at;
}

function nearestColumn(columns: Column[], at: number): number {
  let best = 0;
  for (let k = 1; k < columns.length; k += 1) if (Math.abs(columns[k].at - at) < Math.abs(columns[best].at - at)) best = k;
  return best;
}

const Arrow = ({ x, y, bearing, color, width = 1.5 }: { x: number; y: number; bearing: number; color: string; width?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${Math.round(bearing)})`}>
    <path d="M0 -6 L0 5 M-3.5 -2.5 L0 -6 L3.5 -2.5" fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
  </g>
);

/**
 * Everything that only changes with the data or the layout — day surfaces,
 * headers, bars, arrows, hours — so a swipe re-renders the chosen-hour mark
 * only, not some thousand SVG nodes per frame.
 */
const StripChart = memo(function StripChart({
  columns,
  days,
  layout,
  height,
  forecast,
  waveFocus,
  scale,
  nowAt,
  windUnit,
  waveUnit,
  onDay,
}: {
  columns: Column[];
  days: Day[];
  layout: Layout;
  height: number;
  forecast?: Map<number, TileHour>;
  waveFocus: boolean;
  /** The strongest wind or gust (kn) and the highest wave (m) on the clock. */
  scale: { wind: number; wave: number };
  nowAt?: number;
  windUnit: WindUnit;
  waveUnit: WaveUnit;
  onDay: (day: number) => void;
}) {
  const { col, bar, font, radius, step } = layout;
  const hourY = forecast ? HOUR_Y : BARE_HOUR_Y;
  return (
    <>
      {days.map((day, j) => (
        <g key={day.at}>
          {j % 2 === 1 && <rect className="swd-pm-strip-surf" x={day.x - DAY_GAP / 4} y={0} width={day.end - day.x + DAY_GAP / 2} height={height} rx={12} />}
          <g className="swd-pm-strip-dayhead" data-day={j} onClick={() => onDay(j)}>
            <text x={day.x + 4} y={15} fontSize={12}>
              <tspan className="swd-pm-strip-wd">{weekday(day.at)}</tspan>
              <tspan dx={5} className="swd-pm-strip-dt">{dayDate(day.at)}</tspan>
            </text>
          </g>
        </g>
      ))}
      {columns.map((column) => {
        const cx = column.x + col / 2;
        const data = forecast?.get(column.at);
        const past = nowAt !== undefined && column.at < nowAt - 30 * 60_000;
        const label = step > 1 || column.hour % 2 === 0 ? two(column.hour) : "";
        let body: React.ReactNode = null;
        if (forecast && !waveFocus && data?.wind != null) {
          const wind = data.wind;
          const hP = WIND_BASE + (wind / scale.wind) * WIND_SPAN;
          // As on the Daten tab: every gust that reads as a different number.
          const gust = data.gust != null && data.gust > wind && windValue(data.gust, windUnit) !== windValue(wind, windUnit) ? data.gust : null;
          const hS = gust != null ? WIND_BASE + (gust / scale.wind) * WIND_SPAN : 0;
          const capY = BASE_Y - Math.max(hS, hP + 7);
          const gustFill = gust != null ? windColor(gust) : "";
          body = (
            <>
              {gust != null && (
                <>
                  <rect x={cx - 0.75} y={capY} width={1.5} height={Math.max(0, BASE_Y - hP - capY)} fill={fade(gustFill, 0.6)} />
                  <rect className="swd-pm-tile-gust" x={cx - bar / 2} y={capY} width={bar} height={4} rx={2} fill={gustFill} />
                  <text className="swd-pm-strip-gust font-num" x={cx} y={capY - 4} textAnchor="middle" fontSize={10}>{windValue(gust, windUnit)}</text>
                </>
              )}
              <rect className="swd-pm-tile-bar" x={cx - bar / 2} y={BASE_Y - hP} width={bar} height={hP} rx={radius} fill={windColor(wind)} />
              <text className="font-num" x={cx} y={BASE_Y - hP + 11} textAnchor="middle" fontSize={font} fontWeight={700} fill="#FFFFFF">{windValue(wind, windUnit)}</text>
              {data.windFrom != null && (wind < CALM_KN
                ? <circle cx={cx} cy={ARROW_Y} r={3} fill="none" className="swd-pm-strip-arrow" strokeWidth={1.5} />
                : <Arrow x={cx} y={ARROW_Y} bearing={data.windFrom} color="var(--pm-strip-arrow)" />)}
            </>
          );
        } else if (forecast && waveFocus && data?.wave != null) {
          const wave = data.wave;
          const hM = WAVE_BASE + (wave / scale.wave) * WAVE_SPAN;
          body = (
            <>
              <rect className="swd-pm-tile-bar swd-pm-strip-sea" x={cx - bar / 2} y={BASE_Y - hM} width={bar} height={hM} rx={radius} />
              <text className="swd-pm-strip-value font-num" x={cx} y={BASE_Y - hM - 4} textAnchor="middle" fontSize={font} fontWeight={700}>{waveValue(wave, waveUnit)}</text>
              {data.waveFrom != null && <Arrow x={cx} y={ARROW_Y} bearing={data.waveFrom} color="var(--pm-strip-sea)" width={1.6} />}
            </>
          );
        } else if (!forecast) {
          body = <rect className={column.hour === 0 ? "swd-pm-strip-tick is-midnight" : "swd-pm-strip-tick"} x={cx - 0.5} y={column.hour === 0 ? 24 : 27} width={1} height={column.hour === 0 ? 10 : 6} />;
        }
        return (
          <g key={column.at} opacity={past ? 0.42 : 1}>
            {body}
            {label && <text className="swd-pm-strip-hour font-num" data-at={column.at} x={cx} y={hourY} textAnchor="middle" fontSize={font} fontWeight={600}>{label}</text>}
          </g>
        );
      })}
    </>
  );
});

/**
 * The bottom strip of the wind and wave map. The strip IS the clock: the
 * instant under the fixed reading line (a sixth in from the left) is the one
 * the map shows, continuously — the field blends between published hours, so
 * a swipe plays the wind or the sea forward on the map.
 *
 * H06 (2026-12-22): the full width of the map, docked to the bottom edge.
 * With a place selected every column carries its bar; without one the strip
 * is the bare clock. Scrolled away from now, a "Jetzt" pill jumps back; a tap
 * on a day's name jumps to the same hour that day; the day at the left edge
 * stays pinned there.
 */
export default function ForecastTile({
  hours,
  value,
  nowAt,
  onChange,
  spotHref,
  spotName,
  forecast,
  loading,
  windUnit,
  waveUnit,
  source,
  onClose,
  focus = "wind",
}: {
  hours: number[];
  value?: number;
  nowAt?: number;
  onChange: (at: number, how: { scrub: boolean }) => void;
  /** With a spot selected the strip leads to its Daten tab. */
  spotHref?: string;
  spotName?: string;
  /** Forecast by hour (ms); undefined = no place selected → bare clock. */
  forecast?: Map<number, TileHour>;
  loading?: boolean;
  windUnit: WindUnit;
  waveUnit: WaveUnit;
  /** Model and run behind the forecast, shown with it. */
  source?: string;
  onClose?: () => void;
  /** The wave map draws the sea's bars, the wind map the wind's. */
  focus?: "wind" | "wave";
}) {
  const desktop = useDesktopViewport();
  const layout = desktop ? LAYOUT.desk : LAYOUT.phone;
  const { columns, days, width: chartWidth } = useMemo(() => buildColumns(hours, layout), [hours, layout]);
  // A forecast without a single hour on this clock draws as the bare clock,
  // not as an empty chart.
  const drawn = useMemo(() => (forecast && columns.some((column) => {
    const hour = forecast.get(column.at);
    return hour != null && (hour.wind != null || hour.wave != null);
  }) ? forecast : undefined), [forecast, columns]);
  // Waves only count on this clock: a wave series whose hours all lie off it
  // (an expired wave field) would otherwise leave the chart empty.
  const hasWave = useMemo(() => columns.some((column) => drawn?.get(column.at)?.wave != null), [drawn, columns]);
  // Bars scale to the strongest reading on the clock, floored so a calm
  // spell is not blown up into noise (as the Daten tab's meteogram).
  const scale = useMemo(() => {
    let wind = 0, wave = 0;
    for (const column of columns) {
      const hour = drawn?.get(column.at);
      if (!hour) continue;
      wind = Math.max(wind, hour.wind ?? 0, hour.gust ?? 0);
      wave = Math.max(wave, hour.wave ?? 0);
    }
    return { wind: Math.max(wind, 5), wave: Math.max(wave, 0.5) };
  }, [drawn, columns]);
  const waveFocus = focus === "wave" && hasWave;
  const height = drawn ? CHART_H : BARE_H;

  const box = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const sticky = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    setBoxWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setBoxWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const anchor = Math.round(boxWidth * (desktop ? ANCHOR.desk : ANCHOR.phone));
  const padLeft = Math.max(0, anchor - layout.col / 2);
  const padRight = Math.max(0, boxWidth - anchor - layout.col / 2);

  // While a finger, the mouse or the wheel moves the strip, its scroll sets
  // the clock; otherwise the strip follows the clock (a tap, "Jetzt", a new
  // selection) and its own scroll events are ignored.
  const userUntil = useRef(0);
  const frame = useRef(0);
  const markUser = () => { userUntil.current = performance.now() + 600; };
  const smooth = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth") as ScrollBehavior;

  // The day at the left edge stays pinned there; the next day's name pushes
  // it out. Written straight to the DOM: it moves with every scroll frame.
  const stickyDay = useRef(-1);
  const placeSticky = useCallback(() => {
    const element = strip.current;
    const label = sticky.current;
    if (!element || !label || !days.length) return;
    const left = element.scrollLeft - padLeft;
    let day = 0;
    for (let j = 0; j < days.length; j += 1) if (days[j].x - DAY_GAP / 2 <= left + 14) day = j;
    const next = days[day + 1];
    const nextAt = next ? next.x - DAY_GAP / 2 - left : Infinity;
    label.style.transform = `translateX(${Math.min(0, nextAt - label.offsetWidth)}px)`;
    if (day === stickyDay.current) return;
    stickyDay.current = day;
    const [wd, dt] = label.children as unknown as HTMLElement[];
    wd.textContent = weekday(days[day].at);
    dt.textContent = dayDate(days[day].at);
    element.querySelectorAll<SVGGElement>(".swd-pm-strip-dayhead").forEach((head) => {
      head.style.opacity = Number(head.dataset.day) === day ? "0" : "1";
    });
  }, [days, padLeft]);

  // Follow the clock unless the strip is being moved by hand right now.
  useLayoutEffect(() => {
    const element = strip.current;
    if (!element || value === undefined || !boxWidth) return;
    if (performance.now() >= userUntil.current) {
      const target = offsetOf(columns, value);
      if (Math.abs(element.scrollLeft - target) >= 1) element.scrollLeft = target;
    }
    placeSticky();
  }, [value, columns, boxWidth, placeSticky]);

  useEffect(() => { stickyDay.current = -1; placeSticky(); }, [placeSticky, drawn]);

  const onScroll = () => {
    placeSticky();
    if (performance.now() >= userUntil.current) return;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const element = strip.current;
      if (!element || !columns.length) return;
      onChange(instantAt(columns, element.scrollLeft), { scrub: true });
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /** Jump to an instant: the map at once, the strip slides there. */
  const jumpTo = (at: number) => {
    userUntil.current = 0;
    onChange(at, { scrub: false });
    strip.current?.scrollTo({ left: offsetOf(columns, at), behavior: smooth() });
  };

  // A mouse cannot pan an overflow strip by itself, and an ordinary wheel only
  // scrolls vertically: drag with the mouse, and turn a vertical wheel into
  // time. Touch keeps the browser's native pan (touch-action: pan-x).
  const drag = useRef<{ x: number; left: number; id: number; moved: boolean } | null>(null);
  const moved = useRef(false);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      markUser();
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      element.scrollLeft += event.deltaY;
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    moved.current = false;
    if (event.pointerType !== "mouse" || event.button !== 0) { markUser(); return; }
    drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft, id: event.pointerId, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" && event.buttons) { markUser(); if (Math.abs(event.movementX) > 0) moved.current = true; }
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = event.clientX - current.x;
    if (!current.moved && Math.abs(dx) < 4) return;
    if (!current.moved) {
      current.moved = true;
      moved.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }
    markUser();
    event.currentTarget.scrollLeft = current.left - dx;
  };
  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  // A tap (not a swipe or a drag) on a column picks that hour.
  const onClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (moved.current) { moved.current = false; return; }
    if ((event.target as Element).closest(".swd-pm-strip-dayhead")) return;
    const svg = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - svg.left;
    let pick = 0;
    for (let k = 0; k < columns.length; k += 1) if (Math.abs(columns[k].x + layout.col / 2 - x) < Math.abs(columns[pick].x + layout.col / 2 - x)) pick = k;
    if (columns[pick]) jumpTo(columns[pick].at);
  };

  const onDay = useCallback((j: number) => {
    const day = days[j];
    if (!day || moved.current) return;
    const hourOfDay = value === undefined ? 12 : new Date(value).getHours();
    const target = new Date(day.at);
    target.setHours(hourOfDay, 0, 0, 0);
    const pick = columns[nearestColumn(columns, target.getTime())];
    if (!pick) return;
    userUntil.current = 0;
    onChange(pick.at, { scrub: false });
    strip.current?.scrollTo({ left: offsetOf(columns, pick.at), behavior: smooth() });
  }, [days, columns, value, onChange]);

  const chosen = value === undefined || !columns.length ? -1 : nearestColumn(columns, value);
  const nowColumn = nowAt === undefined || !columns.length ? -1 : nearestColumn(columns, nowAt);
  // "Jetzt" only once the clock has left the current column.
  const away = chosen >= 0 && nowColumn >= 0 && chosen !== nowColumn;
  const nowLeft = away && chosen > nowColumn;
  const column = chosen >= 0 ? columns[chosen] : undefined;
  // The chosen hour's own label gives way to the orange one drawn over it.
  useLayoutEffect(() => {
    const element = strip.current;
    if (!element) return;
    element.querySelectorAll<SVGTextElement>(".swd-pm-strip-hour.is-hidden").forEach((label) => label.classList.remove("is-hidden"));
    if (column) element.querySelector<SVGTextElement>(`.swd-pm-strip-hour[data-at="${column.at}"]`)?.classList.add("is-hidden");
  }, [column, drawn, layout]);

  return (
    <section className={`swd-pm-tile swd-pm-strip${forecast ? " has-forecast" : ""}`} aria-label={forecast ? t("map.forecastAndTime") : t("map.time")}>
      <div ref={box} className="swd-pm-strip-box" style={{ height }}>
        {boxWidth > 0 && <span className="swd-pm-strip-band" aria-hidden="true" style={{ left: padLeft, width: layout.col, height: height - 22 }} />}
        <div
          ref={strip}
          className={`swd-pm-strip-scroll no-scrollbar${dragging ? " is-dragging" : ""}`}
          onScroll={onScroll}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onTouchMove={markUser}
          tabIndex={0}
          role="slider"
          aria-label={t("map.pickHour")}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, columns.length - 1)}
          aria-valuenow={Math.max(0, chosen)}
          aria-valuetext={value !== undefined ? timeLabel(value) : undefined}
          onKeyDown={(event) => {
            if (chosen < 0) return;
            if (event.key === "ArrowRight" && chosen < columns.length - 1) { event.preventDefault(); jumpTo(columns[chosen + 1].at); }
            if (event.key === "ArrowLeft" && chosen > 0) { event.preventDefault(); jumpTo(columns[chosen - 1].at); }
          }}
        >
          <div style={{ width: "max-content", padding: `0 ${padRight}px 0 ${padLeft}px` }}>
            <svg width={chartWidth} height={height} viewBox={`0 0 ${chartWidth} ${height}`} className="swd-pm-strip-svg" onClick={onClick} aria-hidden="true">
              <StripChart columns={columns} days={days} layout={layout} height={height} forecast={drawn} waveFocus={waveFocus} scale={scale} nowAt={nowAt} windUnit={windUnit} waveUnit={waveUnit} onDay={onDay} />
              {column && (
                <g className="swd-pm-strip-pick">
                  <text className="font-num" x={column.x + layout.col / 2} y={drawn ? HOUR_Y : BARE_HOUR_Y} textAnchor="middle" fontSize={layout.font} fontWeight={800} fill={PICK}>{two(column.hour)}</text>
                </g>
              )}
            </svg>
          </div>
        </div>
        <div ref={sticky} className="swd-pm-strip-day" aria-hidden="true"><span className="swd-pm-strip-wd" /><span className="swd-pm-strip-dt" /></div>
        <div className="swd-pm-tile-head">
          <p className="sr-only" role="status">{value !== undefined ? timeLabel(value) : ""}</p>
          {loading && <span className="text-caption text-muted">{t("map.forecastLoading")}</span>}
          {source && <span className="swd-pm-tile-source truncate text-micro text-muted" title={source}>{source}</span>}
          {away && nowAt !== undefined && (
            <button type="button" className="swd-pm-now" onClick={() => jumpTo(columns[nowColumn].at)}>
              {nowLeft ? <ChevronLeftIcon className="text-caption" /> : <ChevronRightIcon className="text-caption" />}
              {t("map.now")}
            </button>
          )}
          {spotHref && (
            <Link to={spotHref} className="swd-pm-strip-link text-caption font-medium" aria-label={spotName ? t("map.toSpotData", { name: spotName }) : t("map.toSpotDataAnon")}>
              <span className="truncate">{spotName ?? t("map.toSpot")}</span>
              <ChevronRightIcon className="text-caption" />
            </Link>
          )}
          {onClose && (
            <button type="button" className="swd-pm-strip-close" aria-label={t("map.closeForecast")} onClick={onClose}>
              <CloseIcon className="text-caption" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
