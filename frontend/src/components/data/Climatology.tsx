import Segmented from "../ui/Segmented";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import type { WindClimatologyRead, WindClimatologySection, WindWindowKey } from "../../lib/api";
import { useWindClimatology } from "../../lib/hooks";
import { InfoIcon } from "../../lib/icons";
import type { Spot } from "../../lib/types";
import { windColor } from "../../lib/windScale";
import { useSiteTheme } from "../../lib/theme";
import YearRangeSlider from "./YearRangeSlider";
import { t } from "i18next";
import { intlLocale, pick as pickLocale } from "../../lib/i18n/locale";

type YearWindow = { fromYear: number; toYear: number };
type Unit = "percent" | "hours";
type View = "raster" | "kurve" | "uhr";

function storedView(): View {
  const value = readSession("wind-view");
  return value === "kurve" || value === "uhr" ? value : "raster";
}

function storedYears(): YearWindow | null {
  try {
    const raw = sessionStorage.getItem("wind-years");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.fromYear === "number" && typeof parsed?.toYear === "number") return parsed;
    }
  } catch {
    // ignore unavailable/blocked sessionStorage
  }
  return null;
}

function readSession(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // ignore unavailable/blocked sessionStorage
  }
}

const monthsShort = () => pickLocale(
  ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
  ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
);
const monthsLong = () => pickLocale(
  ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
  ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
);
const decimalSep = () => pickLocale(",", ".");
const WINDOWS: [WindWindowKey, string][] = [["10_15", "10–15 kn"], ["15_20", "15–20 kn"], ["20_30", "20–30 kn"], ["30_plus", "30+ kn"]];
/** One hue per wind window, taken from the site's wind scale at the window's
 *  lower edge, so the Windmonate speak the same colours as the meteogram. */
const WINDOW_HEX: Record<WindWindowKey, string> = {
  "10_15": windColor(10),
  "15_20": windColor(15),
  "20_30": windColor(20),
  "30_plus": windColor(30),
};

export function metricValue(section: WindClimatologySection, windowKey: WindWindowKey, unit: Unit): number | null {
  const metric = section.windows[windowKey];
  const value = unit === "percent" ? metric?.percent : metric?.hours_per_day;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function storedWindow(): WindWindowKey {
  const value = readSession("wind-window");
  return WINDOWS.some(([key]) => key === value) ? value as WindWindowKey : "15_20";
}

/** Rounds a scale ceiling up to a "nice" step (5/10/25/50/100 family) so axis
 *  labels read as round numbers instead of an arbitrary decimal. */
function niceCeiling(value: number, unit: Unit): number {
  if (value <= 0) return unit === "percent" ? 10 : 2;
  // Even steps only, so the half-way gridline is a round number too.
  const steps = unit === "percent" ? [4, 6, 8, 10, 20, 30, 40, 50, 60, 80, 100] : [1, 2, 3, 4, 6, 8, 12, 16, 20, 24];
  return steps.find((step) => step >= value) ?? (unit === "percent" ? 100 : 24);
}

function formatValue(value: number | null, unit: Unit): string {
  if (value == null) return "–";
  if (unit === "hours") return `${value.toFixed(1).replace(".", decimalSep())} h`;
  const rounded = value > 0 && value < 1 ? value.toFixed(1).replace(".", decimalSep()) : String(Math.round(value));
  return `${rounded} %`;
}

/** Short, readable label for a quarter-month: "1.–7.", "24.–Ende". */
function sectionLabel(section: WindClimatologySection): string {
  const dot = pickLocale(".", "");
  return `${section.day_start}${dot}–${section.day_end === "month_end" ? t("climate.monthEnd") : `${section.day_end}${dot}`}`;
}

/** Index of the quarter-month that contains today, or -1 if none matches. */
function todayIndex(sections: WindClimatologySection[]): number {
  const now = new Date();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return sections.findIndex(
    (s) => s.month === month && day >= s.day_start && (s.day_end === "month_end" || day <= s.day_end),
  );
}

/**
 * Windmonate (V2): how often each wind window blew in daylight, per
 * quarter-month, from ERA5. Two readings of the same numbers, switchable
 * (chosen 2026-11-24):
 *  - Raster — 12 months × 4 quarters; the colour depth runs from the year's
 *    lowest to its highest value in the window's wind-scale hue, the number
 *    sits in the cell, the month mean underneath. The whole year at once.
 *  - Kurve  — one line through all 48 quarters with the highest and lowest
 *    value labelled and today marked; dragging across shows every value.
 *  - Jahresuhr (2026-11-28) — the year as a dial, January at the top, one
 *    segment per quarter whose length is the value; the chosen value sits in
 *    the centre, highest and lowest underneath.
 * Both share one readout line underneath, so a value is always readable in
 * full words, not only as colour or position.
 */
export default function Climatology({ spot }: { spot: Spot }) {
  const [yearWindow, setYearWindow] = useState<YearWindow | null>(storedYears);
  const { data, loading, error, reload } = useWindClimatology(spot.id, yearWindow);
  const [windowKey, setWindowKey] = useState<WindWindowKey>(storedWindow);
  const [unit, setUnit] = useState<Unit>(() => (readSession("wind-unit") === "hours" ? "hours" : "percent"));
  const [view, setView] = useState<View>(storedView);
  const [selected, setSelected] = useState<number | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);

  // Keep the last ready payload on screen while a new year-window request is in
  // flight, so dragging the slider refreshes the values in place instead of
  // dropping to the skeleton (which looked like a full page reload).
  const [display, setDisplay] = useState<WindClimatologyRead | null>(null);
  useEffect(() => { if (data && data.status === "ready") setDisplay(data); }, [data]);
  useEffect(() => { setDisplay(null); setSelected(null); }, [spot.id]);
  const active = data && data.status === "ready" ? data : display;
  const sections = active?.sections;

  const values = useMemo(
    () => (sections ?? []).map((section) => metricValue(section, windowKey, unit)),
    [sections, windowKey, unit],
  );

  if (!active || !sections || sections.length === 0) {
    if (loading) return <ClimatologyEmptyState state="loading" />;
    if (error || data?.status === "failed") return <ClimatologyEmptyState state="error" onRetry={reload} />;
    return <ClimatologyEmptyState state={data?.status === "processing" || data?.status === "pending" ? "pending" : "unavailable"} />;
  }

  const today = todayIndex(sections);
  const current = selected != null && selected < sections.length ? selected : today >= 0 ? today : 0;
  const selectedLabel = WINDOWS.find(([key]) => key === windowKey)![1];
  const hex = WINDOW_HEX[windowKey];
  const hasPositiveValue = values.some((value) => value != null && value > 0);
  const refreshing = loading && !!display; // a year-window change is in flight
  const period = active.period ? `${active.period.start_year}–${active.period.end_year}` : "";

  const pick = (index: number) => setSelected(Math.max(0, Math.min(sections.length - 1, index)));

  // Year-range window: only the START year moves (how far into the past); the end
  // is always the present. A chosen window is re-aggregated server-side from the
  // stored per-year data; the full span sends no params so the edge keeps caching.
  const availableYears = active.available_years ?? null;
  const fromYear = availableYears
    ? Math.max(availableYears.min, Math.min(yearWindow?.fromYear ?? availableYears.min, availableYears.max))
    : null;
  const onYearChange = (nextFrom: number) => {
    if (!availableYears) return;
    const next = nextFrom <= availableYears.min ? null : { fromYear: nextFrom, toYear: availableYears.max };
    setYearWindow(next);
    try {
      if (next) sessionStorage.setItem("wind-years", JSON.stringify(next));
      else sessionStorage.removeItem("wind-years");
    } catch {
      // ignore unavailable/blocked sessionStorage
    }
  };

  const chosen = sections[current];
  const readout = chosen
    ? {
        when: `${sectionLabel(chosen)} ${monthsLong()[chosen.month - 1]}`,
        percent: formatValue(metricValue(chosen, windowKey, "percent"), "percent"),
        hours: formatValue(metricValue(chosen, windowKey, "hours"), "hours"),
      }
    : null;

  // Flush to the content column like the meteogram — no card padding of its own.
  return <div>
    {/* Controls (chosen 2026-11-24, "Legende als Auswahl"): reading and unit
        as two small symbol toggles beside the heading; the wind windows as
        colour chips above the chart — the legend is the choice. */}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lead font-semibold tracking-tight text-ink">{t("climate.title")}</h3>
      <div className="flex items-center gap-2">
        <IconToggle<View>
          label={t("climate.view")}
          value={view}
          onChange={(next) => { setView(next); writeSession("wind-view", next); }}
          options={[
            { id: "raster", label: t("climate.raster"), icon: <RasterIcon /> },
            { id: "kurve", label: t("climate.curve"), icon: <CurveIcon /> },
            { id: "uhr", label: t("climate.dial"), icon: <DialIcon /> },
          ]}
        />
        <IconToggle<Unit>
          label={t("climate.unit")}
          value={unit}
          onChange={(next) => { setUnit(next); writeSession("wind-unit", next); }}
          options={[
            { id: "percent", label: t("climate.percentOfDaylight"), icon: <span className="font-figures text-caption font-bold">%</span> },
            { id: "hours", label: t("climate.hoursPerDay"), icon: <span className="font-figures text-caption font-bold">h</span> },
          ]}
        />
      </div>
    </div>
    {/* All four windows always in one row: equal shares of the width, the
        "kn" dropped on narrow screens so they fit side by side on a phone. */}
    <div className="mt-3 grid grid-cols-4 gap-1.5" role="group" aria-label={t("climate.windows")}>
      {WINDOWS.map(([key, text]) => {
        const on = key === windowKey;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            aria-label={text}
            onClick={() => { setWindowKey(key); writeSession("wind-window", key); }}
            className={`relative inline-flex min-h-7 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-1.5 text-caption sm:px-2.5 font-medium transition-[color,background-color,box-shadow] duration-fast before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] motion-reduce:transition-none ${
              on ? "text-ink" : "text-muted hover:text-ink"
            }`}
            style={{
              boxShadow: `inset 0 0 0 ${on ? "1.5px" : "1px"} ${on ? WINDOW_HEX[key] : "var(--sw-line)"}`,
              background: on ? `color-mix(in oklab, ${WINDOW_HEX[key]} 18%, transparent)` : "transparent",
            }}
          >
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-[2px]" style={{ background: WINDOW_HEX[key] }} />
            <span aria-hidden="true">
              {text.replace(" kn", "")}
              <span className="hidden sm:inline">{" kn"}</span>
            </span>
          </button>
        );
      })}
    </div>
    {active.refresh_status && <p className="mt-3 text-caption text-muted">{t("climate.refreshing")}</p>}

    {/* Year-range window selector — start year only; the end is always "today". */}
    {availableYears && fromYear != null && availableYears.max > availableYears.min && (
      <div className="mt-4 max-w-sm">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-data-label font-medium uppercase text-muted">{t("climate.period")}</span>
          <span className="text-data-value tabular-nums text-ink">{fromYear}–{availableYears.max}</span>
        </div>
        <YearRangeSlider fromYear={fromYear} min={availableYears.min} max={availableYears.max} onChange={onYearChange} />
      </div>
    )}

    {/* Keyed by view: the newly chosen reading fades up into place (.swd-view-in). */}
    <div key={view} className={`swd-view-in mt-5 transition-opacity ${refreshing ? "opacity-60" : ""}`}>
      {view === "raster" ? (
        <Raster sections={sections} values={values} unit={unit} hex={hex} windowKey={windowKey} current={current} today={today} onPick={pick} />
      ) : view === "kurve" ? (
        <Curve sections={sections} values={values} unit={unit} hex={hex} current={current} today={today} onPick={pick} readoutText={readout ? `${readout.when}: ${unit === "percent" ? readout.percent : readout.hours}` : ""} />
      ) : (
        <Dial sections={sections} values={values} unit={unit} hex={hex} current={current} today={today} onPick={pick} readoutText={readout ? `${readout.when}: ${unit === "percent" ? readout.percent : readout.hours}` : ""} />
      )}
    </div>

    {/* The selected value is read in the chart itself (cell number, or the
        moving label on the curve's axis); screen readers get it here. */}
    {readout && (
      <p className="sr-only" aria-live="polite">
        {t("climate.readout", { when: readout.when, window: selectedLabel, percent: readout.percent, hours: readout.hours })}
      </p>
    )}

    {!hasPositiveValue && (
      <p className="mt-3 text-ui text-muted" role="status">
        {t("climate.noHours", { window: selectedLabel })}
      </p>
    )}

    <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-2">
      <p className="text-data-caption text-muted">{`ERA5 · 10 m · ${period} · ${t("climate.daylight")}`}</p>
      <button
        type="button"
        onClick={() => setInfoOpen((open) => !open)}
        aria-expanded={infoOpen}
        aria-controls="climatology-info"
        aria-label={infoOpen ? t("climate.hideMethod") : t("climate.showMethod")}
        title={infoOpen ? t("climate.hideMethod") : t("climate.showMethod")}
        className="-m-1.5 flex h-11 w-11 items-center justify-center rounded-full text-muted transition-colors hover:text-ink"
      >
        <InfoIcon className="h-5 w-5" />
      </button>
    </div>
    {infoOpen && (
      <div id="climatology-info" className="swd-view-in">
        <p className="text-caption leading-relaxed text-muted">{t("climate.methodText")}</p>
        <p className="mt-2 text-caption text-muted">{t("climate.sourceLine", { period, grid: active.grid?.resolution_degrees ?? "–", updated: active.updated_at ? new Date(active.updated_at).toLocaleDateString(intlLocale()) : "" })}</p>
      </div>
    )}
  </div>;
}

// --- Raster: 12 months × 4 quarters ---------------------------------------

/** "#rrggbb" or "rgb(r, g, b)" → [r, g, b], or null for anything else. */
export function parseRgb(value: string): [number, number, number] | null {
  const text = value.trim();
  const hex = text.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (hex) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const rgb = text.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Close enough to the cell's `color-mix(in oklab, …)` for a contrast check:
 *  the margin in RASTER_MIN_CONTRAST covers the difference. */
function mixRgb(a: [number, number, number], b: [number, number, number], share: number): [number, number, number] {
  return a.map((c, i) => Math.round(c * share + b[i] * (1 - share))) as [number, number, number];
}

/** 4.5:1 is WCAG AA for the raster's small figures; 0.15 of headroom absorbs
 *  the sRGB-vs-oklab difference of the estimate above. */
const RASTER_MIN_CONTRAST = 4.65;

export interface RasterPalette {
  band: [number, number, number];
  ink: [number, number, number];
  page: [number, number, number];
}

/**
 * How deep the raster colour may go and which figure colour each depth gets.
 * Mid tones of a window hue can sit where neither the dark ink nor the light
 * page colour reaches 4.5:1 (axe on 2026-12-05: 3.65:1 on 15–20 kn), so the
 * depth scale stops before the first such tone. The order of the tones — and
 * with it the reading "deeper = more" — stays intact; only the top end is
 * compressed for hues that need it.
 */
export function rasterInkScale(hex: string, palette: RasterPalette, floor = 14): {
  maxMix: number;
  inkFor: (mix: number) => "ink" | "page";
} {
  const hue = parseRgb(hex);
  const best = (mix: number) => {
    const ground = hue ? mixRgb(hue, palette.band, mix / 100) : palette.band;
    const ink = contrastRatio(palette.ink, ground);
    const page = contrastRatio(palette.page, ground);
    return ink >= page ? { key: "ink" as const, ratio: ink } : { key: "page" as const, ratio: page };
  };
  let maxMix = floor;
  for (let mix = floor + 1; mix <= 100; mix += 1) {
    if (best(mix).ratio < RASTER_MIN_CONTRAST) break;
    maxMix = mix;
  }
  return { maxMix, inkFor: (mix) => best(mix).key };
}

/** The raster's resolved theme colours, read where the raster renders (so a
 *  theme switch or a scoped token override is honoured). Null until read. */
function useRasterPalette(ref: RefObject<HTMLElement | null>): RasterPalette | null {
  const theme = useSiteTheme();
  const [palette, setPalette] = useState<RasterPalette | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const style = getComputedStyle(node);
    const band = parseRgb(style.getPropertyValue("--sw-band"));
    const ink = parseRgb(style.getPropertyValue("--sw-ink"));
    const page = parseRgb(style.getPropertyValue("--sw-page"));
    setPalette(band && ink && page ? { band, ink, page } : null);
  }, [ref, theme]);
  return palette;
}

function Raster({
  sections, values, unit, hex, windowKey, current, today, onPick,
}: {
  sections: WindClimatologySection[];
  values: (number | null)[];
  unit: Unit;
  hex: string;
  windowKey: WindWindowKey;
  current: number;
  today: number;
  onPick: (index: number) => void;
}) {
  const valid = values.filter((v): v is number => v != null);
  const min = valid.length ? Math.min(...valid) : 0;
  const max = valid.length ? Math.max(...valid) : 0;
  const quarters = sections.slice(0, 4);
  const rasterRef = useRef<HTMLDivElement | null>(null);
  const palette = useRasterPalette(rasterRef);
  const scale = useMemo(() => (palette ? rasterInkScale(hex, palette) : null), [hex, palette]);

  // One tab stop for all 48 cells: arrows move by month (←/→) and quarter (↑/↓).
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const moves: Record<string, number> = { ArrowRight: 4, ArrowLeft: -4, ArrowDown: 1, ArrowUp: -1 };
    const step = moves[event.key];
    if (step == null) return;
    event.preventDefault();
    const next = index + step;
    if (next < 0 || next >= sections.length) return;
    onPick(next);
    const grid = event.currentTarget.closest("[data-wind-raster]");
    grid?.querySelector<HTMLButtonElement>(`[data-index="${next}"]`)?.focus();
  };

  const cell = (index: number) => {
    const section = sections[index];
    const value = values[index];
    if (!section) return <span key={`empty-${index}`} />;
    // Colour depth from the year's lowest to its highest value in this window.
    const share = value == null ? 0 : max > min ? (value - min) / (max - min) : 1;
    // With the theme colours known, depth stops where the figures would drop
    // below 4.5:1 and each cell takes the better-reading figure colour.
    const mix = value == null ? 0 : Math.round(14 + share * ((scale?.maxMix ?? 100) - 14));
    const ink = value == null
      ? "var(--sw-muted)"
      : scale
        ? scale.inkFor(mix) === "page" ? "var(--sw-page)" : "var(--sw-ink)"
        // Before the colours are read (first layout pass, tests): the former rule.
        : windowKey === "20_30" && mix > 45 ? "var(--sw-page)" : mix < 30 ? "var(--sw-ink-soft)" : "var(--sw-ink)";
    const number = value == null ? "–" : unit === "hours" ? value.toFixed(1).replace(".", decimalSep()) : value > 0 && value < 1 ? value.toFixed(1).replace(".", decimalSep()) : Math.round(value);
    const isCurrent = index === current;
    return (
      <button
        key={index}
        type="button"
        data-index={index}
        tabIndex={isCurrent ? 0 : -1}
        aria-pressed={isCurrent}
        aria-label={`${sectionLabel(section)} ${monthsLong()[section.month - 1]}: ${formatValue(value, unit)}`}
        onClick={() => onPick(index)}
        onKeyDown={(event) => onKeyDown(event, index)}
        className={`grid h-8 place-items-center rounded-[6px] font-figures text-micro font-semibold tabular-nums transition-[background-color] duration-base sm:h-9 sm:text-caption ${
          isCurrent ? "outline outline-2 outline-offset-1 outline-ink" : ""
        }`}
        style={{
          background: value == null ? "var(--sw-band)" : `color-mix(in oklab, ${hex} ${mix}%, var(--sw-band))`,
          color: ink,
          boxShadow: index === today ? "inset 0 -2px 0 var(--sw-ink)" : undefined,
        }}
      >
        {number}
      </button>
    );
  };

  const monthMean = (month: number) => {
    const own = values.slice(month * 4, month * 4 + 4).filter((v): v is number => v != null);
    if (!own.length) return "–";
    const mean = own.reduce((a, b) => a + b, 0) / own.length;
    return unit === "hours" ? mean.toFixed(1).replace(".", decimalSep()) : Math.round(mean);
  };

  return (
    <div>
      <div
        ref={rasterRef}
        data-wind-raster
        role="group"
        aria-label={t("climate.rasterLabel", { unit: unit === "percent" ? t("climate.percentOfDaylight") : t("climate.hoursPerDay") })}
        className="grid grid-cols-[2.25rem_repeat(12,minmax(0,1fr))] gap-0.5 sm:grid-cols-[3.5rem_repeat(12,minmax(0,1fr))] sm:gap-1"
      >
        <span aria-hidden="true" />
        {monthsShort().map((month) => (
          <span key={month} aria-hidden="true" className="pb-1 text-center text-micro text-muted sm:text-data-caption">{month}</span>
        ))}
        {quarters.map((quarter, q) => (
          <div key={quarter.section} className="contents">
            <span aria-hidden="true" className="flex items-center text-micro tabular-nums text-muted sm:text-data-caption">{sectionLabel(quarter)}</span>
            {monthsShort().map((_, month) => cell(month * 4 + q))}
          </div>
        ))}
        <span aria-hidden="true" className="border-t border-line pt-1.5 text-micro text-muted sm:text-data-caption">{t("climate.mean")}</span>
        {monthsShort().map((month, i) => (
          <span key={month} aria-hidden="true" className="border-t border-line pt-1.5 text-center font-figures text-caption font-bold tabular-nums text-ink sm:text-data-value">{monthMean(i)}</span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-data-caption text-muted" aria-hidden="true">
        <span className="font-figures tabular-nums">{formatValue(min, unit)}</span>
        <span className="h-2 w-32 rounded-full" style={{ background: `linear-gradient(90deg, color-mix(in oklab, ${hex} 14%, var(--sw-band)), ${hex})` }} />
        <span className="font-figures tabular-nums">{formatValue(max, unit)}</span>
        <span>{t("climate.underlineToday")}</span>
      </div>
    </div>
  );
}

// --- Kurve: one line through the 48 quarters --------------------------------

const CURVE_W = 1000;
const CURVE_H = 220;

function Curve({
  sections, values, unit, hex, current, today, onPick, readoutText,
}: {
  sections: WindClimatologySection[];
  values: (number | null)[];
  unit: Unit;
  hex: string;
  current: number;
  today: number;
  onPick: (index: number) => void;
  readoutText: string;
}) {
  const count = sections.length;
  const valid = values.map((v, i) => [v, i] as const).filter((p): p is readonly [number, number] => p[0] != null);
  const peak = valid.length ? Math.max(...valid.map(([v]) => v)) : 0;
  const scaleMax = niceCeiling(peak * 1.1, unit);
  const x = (i: number) => ((i + 0.5) / count) * 100; // percent of width
  const y = (v: number) => (1 - v / scaleMax) * 100; // percent of height

  // Line and area, broken where a quarter has no value.
  // A light smoothing of the drawn line only (neighbours weighted ¼ · ½ · ¼),
  // so single quarter-month spikes don't read as needles. Every number shown
  // — axis reading, high, low — stays the exact value; the markers sit on the
  // drawn line.
  const drawn = values.map((v, i) => {
    if (v == null) return null;
    const prev = values[i - 1] ?? v;
    const next = values[i + 1] ?? v;
    return prev * 0.25 + v * 0.5 + next * 0.25;
  });
  const yDrawn = (i: number) => y(drawn[i] ?? values[i] ?? 0);
  const runs: [number, number][][] = [];
  values.forEach((v, i) => {
    if (v == null) return;
    const point: [number, number] = [(x(i) / 100) * CURVE_W, (yDrawn(i) / 100) * CURVE_H];
    const last = runs[runs.length - 1];
    if (last && values[i - 1] != null) last.push(point);
    else runs.push([point]);
  });
  // Drawn as a smooth monotone curve through the exact values (2026-11-24):
  // the corners round off, but the line never overshoots a value and the
  // dots and readings still sit on it.
  const line = runs.map(smoothPath).join(" ");
  const area = runs
    .filter((run) => run.length > 1)
    .map((run) => `${smoothPath(run)} L${run[run.length - 1][0].toFixed(1)} ${CURVE_H} L${run[0][0].toFixed(1)} ${CURVE_H} Z`)
    .join(" ");

  const hi = valid.reduce((best, p) => (p[0] > best[0] ? p : best), valid[0] ?? [0, 0]);
  const lo = valid.reduce((best, p) => (p[0] < best[0] ? p : best), valid[0] ?? [0, 0]);
  const axis = [0, 0.5, 1].map((f) => scaleMax * f);
  const axisLabel = (v: number) => (unit === "hours" ? (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", decimalSep())) : String(Math.round(v)));

  const indexAt = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.floor(((event.clientX - rect.left) / rect.width) * count);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: count - 1 };
    const next = keys[event.key];
    if (next == null) return;
    event.preventDefault();
    onPick(next);
  };

  const currentValue = values[current];
  const annotation = (index: number, value: number, label: string, above: boolean) => {
    const left = x(index);
    const top = yDrawn(index);
    const alignRight = left > 55;
    return (
      <span
        className="pointer-events-none absolute whitespace-nowrap text-data-caption text-ink-soft"
        style={{
          top: `calc(${top}% ${above && top > 14 ? "- 1.6rem" : "+ 0.6rem"})`,
          ...(alignRight ? { right: `calc(${100 - left}% + 0.4rem)` } : { left: `calc(${left}% + 0.5rem)` }),
        }}
      >
        {label} <span className="font-figures font-semibold tabular-nums text-ink">{formatValue(value, unit)}</span>
        <span className="hidden sm:inline">{" · "}{sectionLabel(sections[index])} {monthsShort()[sections[index].month - 1]}</span>
      </span>
    );
  };

  return (
    <div className="pt-5">
      <div
        role="slider"
        tabIndex={0}
        aria-label={t("climate.curveLabel")}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={current + 1}
        aria-valuetext={readoutText}
        onPointerDown={(event) => onPick(indexAt(event))}
        onPointerMove={(event) => { if (event.pointerType === "mouse" || event.buttons) onPick(indexAt(event)); }}
        onKeyDown={onKeyDown}
        className="relative h-56 touch-pan-y"
      >
        {axis.map((_, i) => (
          <div key={i} className="absolute inset-x-0 border-t border-line" style={{ top: `${(1 - i / 2) * 100}%` }} aria-hidden="true" />
        ))}
        <svg viewBox={`0 0 ${CURVE_W} ${CURVE_H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          <path d={area} fill={hex} fillOpacity={0.16} />
          <path d={line} fill="none" stroke={hex} strokeWidth={2.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
        {/* Axis values sit on their own gridline inside the plot (chosen
            2026-11-24, "Werte in der Fläche"): no gutter, the curve gets the
            full width. A small page-coloured ground keeps them legible over
            the curve; the top value carries the unit. A value steps aside
            while the moving reading passes over it. */}
        {axis.map((v, i) => {
          const near = currentValue != null && Math.abs(y(v) - yDrawn(current)) < 12;
          return (
            <span
              key={`label-${i}`}
              aria-hidden="true"
              className={`pointer-events-none absolute left-0 bg-page pr-1 font-figures text-data-caption leading-none tabular-nums text-muted transition-opacity duration-fast ${near ? "opacity-0" : "opacity-100"}`}
              style={{ top: `calc(${(1 - i / 2) * 100}% - ${i === 0 ? "0.875rem" : "1rem"})` }}
            >
              {axisLabel(v)}{i === axis.length - 1 ? (unit === "hours" ? " h" : " %") : ""}
            </span>
          );
        })}
        {/* The value under the cursor, riding the left edge at its height. */}
        {currentValue != null && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0 rounded-[6px] bg-ink px-1.5 py-0.5 font-figures text-data-caption font-bold leading-none tabular-nums text-page"
            style={{ top: `calc(${yDrawn(current)}% - 0.6rem)` }}
          >
            {unit === "hours" ? currentValue.toFixed(1).replace(".", decimalSep()) : Math.round(currentValue)}
          </span>
        )}
        {today >= 0 && (
          <div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-muted" style={{ left: `${x(today)}%` }} aria-hidden="true">
            <span className={`absolute -top-5 whitespace-nowrap text-data-caption text-muted ${x(today) > 85 ? "right-1" : "left-1"}`}>{t("climate.today")}</span>
          </div>
        )}
        {valid.length > 0 && (
          <div aria-hidden="true">
            <span className="pointer-events-none absolute -ml-[4.5px] -mt-[4.5px] h-[9px] w-[9px] rounded-full bg-page ring-2 ring-ink" style={{ left: `${x(hi[1])}%`, top: `${yDrawn(hi[1])}%` }} />
            <span className="pointer-events-none absolute -ml-[4.5px] -mt-[4.5px] h-[9px] w-[9px] rounded-full bg-page ring-2 ring-ink" style={{ left: `${x(lo[1])}%`, top: `${yDrawn(lo[1])}%` }} />
            {annotation(hi[1], hi[0], t("climate.highest"), true)}
            {hi[1] !== lo[1] && annotation(lo[1], lo[0], t("climate.lowest"), false)}
          </div>
        )}
        <div className="pointer-events-none absolute inset-y-0 w-px bg-ink" style={{ left: `${x(current)}%` }} aria-hidden="true" />
        {currentValue != null && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -ml-[4.5px] -mt-[4.5px] h-[9px] w-[9px] rounded-full bg-page ring-2 ring-ink"
            style={{ left: `${x(current)}%`, top: `${yDrawn(current)}%` }}
          />
        )}
      </div>
      <div className="grid grid-cols-12 text-micro text-muted sm:text-data-caption" aria-hidden="true">
        {monthsShort().map((month) => <span key={month} className="border-l border-line pl-0.5 sm:pl-1">{month}</span>)}
      </div>
    </div>
  );
}

// --- Jahresuhr: the year as a dial ------------------------------------------

const DIAL = 360; // viewBox edge; the dial scales with the column width
const DIAL_C = DIAL / 2;
const DIAL_R0 = 50; // inner ring: room for the chosen value
const DIAL_RMAX = 132; // leaves room for the wave to grow out of the ring
const DIAL_RLABEL = 168;
const DIAL_GAP = 0.012; // radians between neighbouring segments
const DIAL_GROW = 22; // how far the chosen segment grows out (viewBox units)
/** The wave (chosen 2026-11-28, "H2 / M1"): the chosen quarter grows out of
 *  the ring and its neighbours rise with it, as under a lens. Offsets −2…+2. */
const DIAL_WAVE = [0.14, 0.4, 1, 0.4, 0.14];
const DIAL_OPEN_MS = 300; // growing
const DIAL_CLOSE_MS = 200; // sinking back: closing is shorter than opening

export function waveTargets(center: number, count: number): number[] {
  const targets = new Array<number>(count).fill(0);
  if (center < 0 || count === 0) return targets;
  DIAL_WAVE.forEach((amount, k) => {
    targets[(((center + k - 2) % count) + count) % count] = amount;
  });
  return targets;
}

/** The house curve cubic-bezier(0.22, 1, 0.36, 1), for frame-driven motion. */
export function houseEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x1 = 0.22, y1 = 1, x2 = 0.36, y2 = 1;
  const bx = (u: number) => 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u ** 2 * x2 + u ** 3;
  const by = (u: number) => 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u ** 2 * y2 + u ** 3;
  const dx = (u: number) => 3 * (1 - u) ** 2 * x1 + 6 * (1 - u) * u * (x2 - x1) + 3 * u ** 2 * (1 - x2);
  let u = t;
  for (let k = 0; k < 8; k += 1) {
    const slope = dx(u);
    if (Math.abs(slope) < 1e-6) break;
    u = Math.min(1, Math.max(0, u - (bx(u) - t) / slope));
  }
  return by(u);
}

/**
 * Growth (0…1) of every segment, eased toward the wave around `current`.
 * Each segment retargets from wherever it is, so a held finger sliding round
 * the dial flows from segment to segment instead of restarting. Under
 * reduced motion the wave is set without animation.
 */
function useDialWave(current: number, count: number): number[] {
  const [growth, setGrowth] = useState<number[]>(() => waveTargets(current, count));
  const growthRef = useRef(growth);
  const tweens = useRef(new Map<number, { from: number; to: number; ms: number; start: number | null }>());
  const frame = useRef<number | null>(null);

  useEffect(() => {
    const targets = waveTargets(current, count);
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced || growthRef.current.length !== count) {
      tweens.current.clear();
      growthRef.current = targets;
      setGrowth(targets);
      return;
    }
    targets.forEach((to, i) => {
      const from = growthRef.current[i] ?? 0;
      const running = tweens.current.get(i);
      if (Math.abs(from - to) < 0.001 && !running) return;
      if (running && running.to === to) return;
      tweens.current.set(i, { from, to, ms: to > from ? DIAL_OPEN_MS : DIAL_CLOSE_MS, start: null });
    });
    if (frame.current != null || tweens.current.size === 0) return;
    const step = (now: number) => {
      const next = growthRef.current.slice();
      tweens.current.forEach((tween, i) => {
        if (tween.start == null) tween.start = now;
        const t = Math.min(1, (now - tween.start) / tween.ms);
        next[i] = tween.from + (tween.to - tween.from) * houseEase(t);
        if (t >= 1) tweens.current.delete(i);
      });
      growthRef.current = next;
      setGrowth(next);
      frame.current = tweens.current.size ? requestAnimationFrame(step) : null;
    };
    frame.current = requestAnimationFrame(step);
  }, [current, count]);

  useEffect(() => () => { if (frame.current != null) cancelAnimationFrame(frame.current); }, []);
  return growth;
}

/** Angle of the start of section `i`, January at 12 o'clock, clockwise. */
function dialAngle(i: number, count: number): number {
  return (i / count) * Math.PI * 2 - Math.PI / 2;
}

function dialPoint(r: number, a: number): string {
  return `${(DIAL_C + r * Math.cos(a)).toFixed(1)} ${(DIAL_C + r * Math.sin(a)).toFixed(1)}`;
}

function wedgePath(i: number, count: number, r: number, gap = DIAL_GAP): string {
  const a0 = dialAngle(i, count) + gap;
  const a1 = dialAngle(i + 1, count) - gap;
  return `M${dialPoint(DIAL_R0, a0)} L${dialPoint(r, a0)} A${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${dialPoint(r, a1)} L${dialPoint(DIAL_R0, a1)} A${DIAL_R0} ${DIAL_R0} 0 0 0 ${dialPoint(DIAL_R0, a0)} Z`;
}

const dialPct = (v: number) => `${((v / DIAL) * 100).toFixed(2)}%`;

function Dial({
  sections, values, unit, hex, current, today, onPick, readoutText,
}: {
  sections: WindClimatologySection[];
  values: (number | null)[];
  unit: Unit;
  hex: string;
  current: number;
  today: number;
  onPick: (index: number) => void;
  readoutText: string;
}) {
  const count = sections.length;
  const valid = values.map((v, i) => [v, i] as const).filter((p): p is readonly [number, number] => p[0] != null);
  const peak = valid.length ? Math.max(...valid.map(([v]) => v)) : 0;
  const scaleMax = niceCeiling(peak * 1.05, unit);
  const radius = (v: number) => Math.max(DIAL_R0 + 2, DIAL_R0 + (v / scaleMax) * (DIAL_RMAX - DIAL_R0));
  const growth = useDialWave(current, count);
  const held = useRef(false);

  // Resting segments share one path; rising ones are drawn on their own, the
  // chosen one last so it always sits on top of its neighbours.
  const lift = (i: number) => (i === current ? 0 : growth[i] ?? 0);
  const wedges = values.map((v, i) => (v == null || lift(i) > 0.001 ? "" : wedgePath(i, count, radius(v)))).join(" ");
  const rising = values.map((v, i) => (v == null || lift(i) <= 0.001 ? null : { i, d: wedgePath(i, count, radius(v) + DIAL_GROW * lift(i)) }))
    .filter((w): w is { i: number; d: string } => w != null);
  const chosenGrowth = growth[current] ?? 0;
  const chosenPath = values[current] != null
    ? wedgePath(current, count, radius(values[current] as number) + DIAL_GROW * chosenGrowth, DIAL_GAP * (1 - chosenGrowth) - 0.006 * chosenGrowth)
    : null;
  // Month boundaries as spokes, month names at the middle of their quarters.
  const months = monthsShort().map((label, m) => {
    const own = sections.map((s, i) => (s.month === m + 1 ? i : -1)).filter((i) => i >= 0);
    if (!own.length) return null;
    const mid = dialAngle((own[0] + own[own.length - 1] + 1) / 2, count);
    return { label, start: own[0], x: DIAL_C + DIAL_RLABEL * Math.cos(mid), y: DIAL_C + DIAL_RLABEL * Math.sin(mid), month: m + 1 };
  }).filter((m): m is NonNullable<typeof m> => m != null);
  const spokes = months.map((m) => `M${dialPoint(DIAL_R0, dialAngle(m.start, count))} L${dialPoint(DIAL_RMAX + 4, dialAngle(m.start, count))}`).join(" ");
  const rings = [0.5, 1].map((f) => ({ value: scaleMax * f, r: DIAL_R0 + f * (DIAL_RMAX - DIAL_R0) }));
  const todayTick = today >= 0
    ? `M${dialPoint(DIAL_RMAX + 8, dialAngle(today + 0.5, count))} L${dialPoint(DIAL_RMAX + 14, dialAngle(today + 0.5, count))}`
    : "";

  const hi = valid.reduce((best, p) => (p[0] > best[0] ? p : best), valid[0] ?? [0, 0]);
  const lo = valid.reduce((best, p) => (p[0] < best[0] ? p : best), valid[0] ?? [0, 0]);
  const currentValue = values[current];
  const chosen = sections[current];
  const ringLabel = (v: number, top: boolean) =>
    `${unit === "hours" ? (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", decimalSep())) : String(Math.round(v))}${top ? (unit === "hours" ? " h" : " %") : ""}`;

  const indexAt = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - rect.left - rect.width / 2;
    const dy = event.clientY - rect.top - rect.height / 2;
    let angle = Math.atan2(dy, dx) + Math.PI / 2;
    if (angle < 0) angle += Math.PI * 2;
    return Math.min(count - 1, Math.floor((angle / (Math.PI * 2)) * count));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: current + 1, ArrowDown: current + 1, ArrowLeft: current - 1, ArrowUp: current - 1, Home: 0, End: count - 1 };
    const next = keys[event.key];
    if (next == null) return;
    event.preventDefault();
    onPick(next);
  };

  const stat = (label: string, point: readonly [number, number]) => (
    <div className="min-w-0">
      <span className="block text-data-label font-medium uppercase text-muted">{label}</span>
      <span className="mt-1 block font-figures text-data-value font-semibold tabular-nums text-ink">{formatValue(point[0], unit)}</span>
      <span className="block text-data-caption text-ink-soft">{sectionLabel(sections[point[1]])} {monthsLong()[sections[point[1]].month - 1]}</span>
    </div>
  );

  return (
    <div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={t("climate.dialLabel")}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={current + 1}
        aria-valuetext={readoutText}
        // A held finger is captured, so it keeps steering the wave even when
        // it slides past the dial's edge; touch-none stops the page from
        // scrolling away underneath it.
        onPointerDown={(event) => {
          held.current = true;
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* not supported */ }
          onPick(indexAt(event));
        }}
        onPointerMove={(event) => { if (held.current || event.pointerType === "mouse") onPick(indexAt(event)); }}
        onPointerUp={() => { held.current = false; }}
        onPointerCancel={() => { held.current = false; }}
        onKeyDown={onKeyDown}
        className="relative mx-auto aspect-square w-full max-w-sm touch-none select-none"
      >
        <svg viewBox={`0 0 ${DIAL} ${DIAL}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          {rings.map((ring) => (
            <circle key={ring.r} cx={DIAL_C} cy={DIAL_C} r={ring.r} fill="none" strokeWidth={1} style={{ stroke: "var(--sw-line)" }} />
          ))}
          <path d={spokes} fill="none" strokeWidth={1} style={{ stroke: "var(--sw-line)" }} />
          <path d={wedges} fill={hex} />
          {rising.map((w) => <path key={w.i} d={w.d} fill={hex} />)}
          {chosenPath && (
            <>
              <path d={chosenPath} fill={hex} />
              <path d={chosenPath} fill="none" strokeWidth={2} strokeLinejoin="round" style={{ stroke: "var(--sw-ink)", opacity: Math.min(1, chosenGrowth * 1.5) }} />
            </>
          )}
          {todayTick && <path d={todayTick} fill="none" strokeWidth={2} strokeLinecap="round" style={{ stroke: "var(--sw-ink)" }} />}
        </svg>
        {/* Zero-size anchors centre each label on its point without a
            half-pixel translate. */}
        {months.map((m) => (
          <span key={m.label} aria-hidden="true" className="pointer-events-none absolute flex h-0 w-0 items-center justify-center" style={{ left: dialPct(m.x), top: dialPct(m.y) }}>
            <span className={`whitespace-nowrap text-caption ${chosen?.month === m.month ? "font-semibold text-ink" : "text-muted"}`}>{m.label}</span>
          </span>
        ))}
        {rings.map((ring, i) => (
          <span
            key={`ring-${ring.r}`}
            aria-hidden="true"
            className="pointer-events-none absolute bg-page px-0.5 font-figures text-micro tabular-nums text-muted"
            style={{ left: "calc(50% + 0.25rem)", bottom: dialPct(DIAL - (DIAL_C - ring.r)) }}
          >
            {ringLabel(ring.value, i === rings.length - 1)}
          </span>
        ))}
        {/* The centre carries the value only (M1, 2026-11-28); when it
            applies is the bold month outside and the line underneath. */}
        {chosen && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="font-figures text-lead font-semibold tabular-nums text-ink">{formatValue(currentValue ?? null, unit)}</span>
          </div>
        )}
      </div>
      {chosen && (
        <p className="mt-2 text-center text-data-caption text-muted" aria-hidden="true">
          {sectionLabel(chosen)} {monthsLong()[chosen.month - 1]}{current === today ? t("climate.todaySuffix") : ""}
        </p>
      )}
      {valid.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-4">
          {stat(t("climate.highest"), hi)}
          {stat(t("climate.lowest"), lo)}
        </div>
      )}
      <p className="mt-3 text-data-caption text-muted" aria-hidden="true">{t("climate.dialHint")}</p>
    </div>
  );
}

function ClimatologyEmptyState({ state, onRetry }: {
  state: "loading" | "pending" | "unavailable" | "error";
  onRetry?: () => void;
}) {
  const copy = {
    loading: t("climate.loading"),
    pending: t("climate.pending"),
    unavailable: t("climate.unavailable"),
    error: t("climate.error"),
  }[state];

  return (
    <div aria-live="polite">
      <h3 className="text-lead font-semibold tracking-tight text-ink">{t("climate.title")}</h3>
      <div className="mt-5 grid grid-cols-12 gap-0.5 sm:gap-1" aria-hidden="true">
        {Array.from({ length: 48 }).map((_, i) => (
          <span
            key={i}
            className={`h-8 rounded-[6px] bg-line-soft sm:h-9 ${state === "loading" ? "animate-pulse" : ""}`}
            style={{ animationDelay: `${(i % 12) * 30}ms` }}
          />
        ))}
      </div>
      <div role={state === "error" ? "alert" : "status"} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="text-ui text-muted">{copy}</p>
        {state === "error" && onRetry && (
          <button type="button" onClick={onRetry} className="text-ui font-medium text-teal underline decoration-teal/40 underline-offset-4 hover:text-teal-hover">
            {t("climate.retry")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Two or more symbol buttons in a small band tray; the pressed one is the
 *  ink chip. 28px high, with the tap target extended to 44px. */
// The Windmonate symbol switches: the site's small Segmented switch with a
// symbol per option (2026-11-25: one switch for the whole Daten tab, with the
// language switch's motion; until then a tray without a sliding surface).
function IconToggle<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (next: T) => void;
  options: { id: T; label: string; icon: React.ReactNode }[];
}) {
  return (
    <Segmented
      size="sm"
      label={label}
      value={value}
      onChange={onChange}
      options={options.map((option) => ({ id: option.id, label: option.icon, ariaLabel: option.label, title: option.label }))}
    />
  );
}

function RasterIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="3" y="5" width="5" height="5" rx="1" /><rect x="10" y="5" width="5" height="5" rx="1" /><rect x="17" y="5" width="4" height="5" rx="1" />
      <rect x="3" y="13" width="5" height="5" rx="1" /><rect x="10" y="13" width="5" height="5" rx="1" /><rect x="17" y="13" width="4" height="5" rx="1" />
    </svg>
  );
}

function CurveIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M3 17c3-6 5-9 8-6s5 2 10-6" />
    </svg>
  );
}

function DialIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v4M20.5 12h-4M12 20.5v-4M3.5 12h4" />
    </svg>
  );
}

/**
 * Monotone cubic path (Fritsch–Carlson) through the points: rounded corners
 * without the overshoot a plain spline would add above a peak or below a dip.
 */
function smoothPath(points: [number, number][]): string {
  const n = points.length;
  if (n === 0) return "";
  if (n < 3) return points.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join(" ");
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(points[i + 1][0] - points[i][0]);
    slope.push((points[i + 1][1] - points[i][1]) / (dx[i] || 1));
  }
  const tangent: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i += 1) {
    tangent.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  }
  tangent.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i += 1) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i] / slope[i];
    const b = tangent[i + 1] / slope[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      tangent[i] = t * a * slope[i];
      tangent[i + 1] = t * b * slope[i];
    }
  }
  let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const third = dx[i] / 3;
    d += ` C${(x0 + third).toFixed(1)} ${(y0 + tangent[i] * third).toFixed(1)} ${(x1 - third).toFixed(1)} ${(y1 - tangent[i + 1] * third).toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  }
  return d;
}
