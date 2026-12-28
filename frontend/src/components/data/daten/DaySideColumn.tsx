import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "i18next";
import type { NormalizedForecastHour, NormalizedForecastSeries } from "../../../lib/forecastNormalization";
import { spotForecastDayHours } from "../../../lib/spotForecastWindow";
import { windColor } from "../../../lib/windScale";
import { weatherModelInfo } from "../../../lib/weatherModels";
import { usePresence } from "../../../lib/usePresence";
import { useSpotDataScope, formatWind, windUnitLabel } from "../../../state/SpotDataScope";
import Checkbox from "../../ui/Checkbox";
import { hasValidSpread } from "../meteogramModel";
import { useSummaryDay } from "./useSummaryDay";

/**
 * The column beside the day view on wide screens, under it on phones: the
 * model spread. Since 2026-12-28 the weather models are named and can be
 * picked (variant C of the canvas "Modellspanne mit Modellauswahl"): the
 * graph shows the spread of the picked models, the list under it what each
 * one says at the shown hour. On wide screens the column takes exactly the
 * height of the day view beside it and never makes the page longer; its
 * dividing line sits at the height of the line under the big number.
 */
export default function DaySideColumn({ forecast }: { forecast: NormalizedForecastSeries }) {
  const day = useSummaryDay(forecast);
  const hours = useMemo(() => (day ? spotForecastDayHours(day) : []), [day]);
  // Every model that appears in the forecast, in the backend's order, so the
  // list stays the same from day to day.
  const modelIds = useMemo(() => {
    const ids: string[] = [];
    for (const d of forecast.days) {
      for (const h of d.hours) {
        for (const id of Object.keys(h.wind_models ?? {})) if (!ids.includes(id)) ids.push(id);
      }
    }
    return ids;
  }, [forecast]);
  // All models start picked; the column remembers the ones taken out while
  // the page is open (a model that turns up later is picked).
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  if (hours.length < 2) return null;
  return (
    <DayModelSpread
      hours={hours}
      modelIds={modelIds}
      excluded={excluded}
      onExcludedChange={setExcluded}
    />
  );
}

type HourBand = { low: number; mid: number; high: number };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(half)] : (sorted[half - 1] + sorted[half]) / 2;
}

/**
 * The band of one hour. With per-model values: lowest to highest picked
 * model; the dot is the site's consensus while every model is picked,
 * otherwise the median of the picked ones. Without them (an older forecast):
 * the stored spread, as before.
 */
function hourBand(hour: NormalizedForecastHour, picked: string[] | null, allPicked: boolean): HourBand | null {
  if (picked && hour.wind_models) {
    const values = picked.map((id) => hour.wind_models![id]).filter((v): v is number => v != null);
    if (values.length === 0) return null;
    const consensus = allPicked && hasValidSpread(hour) ? hour.wind_spread!.median! : null;
    return { low: Math.min(...values), high: Math.max(...values), mid: consensus ?? median(values) };
  }
  if (!hasValidSpread(hour)) return null;
  const band = hour.wind_spread!;
  return { low: band.low!, mid: band.median!, high: band.high! };
}

/** The drawing area's size in CSS pixels, so the graph fills it 1:1. */
function useBoxSize(ref: React.RefObject<HTMLDivElement | null>): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const width = Math.floor(box.clientWidth);
      const height = Math.floor(box.clientHeight);
      setSize((prev) => (prev && prev.width === width && prev.height === height ? prev : width > 0 && height > 0 ? { width, height } : null));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

const PAD_L = 8;
const PAD_R = 8;
const PAD_T = 8;
const AXIS_H = 18;

function DayModelSpread({
  hours,
  modelIds,
  excluded,
  onExcludedChange,
}: {
  hours: NormalizedForecastHour[];
  modelIds: string[];
  excluded: ReadonlySet<string>;
  onExcludedChange: (next: ReadonlySet<string>) => void;
}) {
  const { windUnit, selectedAtUtc } = useSpotDataScope();

  const named = modelIds.length >= 2;
  const picked = named ? modelIds.filter((id) => !excluded.has(id)) : null;
  const allPicked = named && picked!.length === modelIds.length;
  const bands = hours.map((h) => hourBand(h, picked, allPicked));
  const withBand = bands.filter((b): b is HourBand => b != null);
  // Nothing to show at all (no spread, no models): the column stays empty as before.
  if (!named && withBand.length < 2) return null;

  const unit = windUnitLabel(windUnit);
  const selected = hours.findIndex((h) => h.utcKey === selectedAtUtc);
  // The reading follows the selection; off this day, the day's middle hour.
  const shownIndex = selected >= 0 ? selected : Math.floor(hours.length / 2);
  const shown = hours[shownIndex];
  const shownBand = bands[shownIndex];
  const time = shown.localTime.slice(0, 5);

  // The scale holds every model, picked or not, so it does not jump when
  // models are picked.
  const everyValue = hours.flatMap((h) => [
    ...Object.values(h.wind_models ?? {}),
    ...(hasValidSpread(h) ? [h.wind_spread!.high!] : []),
  ]);
  const top = Math.max(20, Math.ceil(Math.max(0, ...everyValue) / 5) * 5);

  const perModel = picked
    ? picked
        .map((id) => ({ id, value: shown.wind_models?.[id] }))
        .filter((row): row is { id: string; value: number } => row.value != null)
        .sort((a, b) => b.value - a.value)
    : [];

  return (
    <section aria-label={t("data.daySpreadTitle")} className="flex flex-col gap-3 lg:absolute lg:inset-0">
      {/* Header — as tall as the big number beside it (an invisible figure in
          the same type holds the height), so both dividing lines meet. */}
      <div className="flex flex-col gap-3">
        <div className="flex items-end justify-between gap-4">
          <span aria-hidden="true" className="invisible w-0 overflow-hidden text-display-lg font-light leading-none">0</span>
          <div className="mr-auto flex min-w-0 flex-col gap-1">
            <h3 className="text-ui font-medium text-ink">{t("data.daySpreadTitle")}</h3>
            <p className="text-ui tabular-nums text-muted" aria-live="polite">
              {t("data.daySpreadAt", { time })}{" "}
              <span className="font-medium text-ink">
                {shownBand
                  ? shownBand.low === shownBand.high
                    ? `${formatWind(shownBand.mid, windUnit)} ${unit}`
                    : `${formatWind(shownBand.low, windUnit)}–${formatWind(shownBand.high, windUnit)} ${unit}`
                  : t("data.daySpreadNoModel")}
              </span>
            </p>
          </div>
          {named && <ModelPicker modelIds={modelIds} excluded={excluded} onChange={onExcludedChange} />}
        </div>
        <div className="border-t border-line" />
      </div>

      <SpreadGraph hours={hours} bands={bands} top={top} selected={selected} />

      {named && (
        <div className="flex min-h-0 shrink flex-col lg:overflow-y-auto">
          <p className="pb-1 text-data-caption tabular-nums text-muted">{t("data.daySpreadPerModel", { time })}</p>
          {perModel.length === 0 ? (
            <p className="border-t border-line-soft py-1.5 text-ui text-muted">{t("data.daySpreadNoModel")}</p>
          ) : (
            <ul>
              {perModel.map(({ id, value }) => (
                <li
                  key={id}
                  className="grid h-7 grid-cols-[minmax(0,7rem)_minmax(0,1fr)_3.25rem] items-center gap-3 border-t border-line-soft"
                >
                  <span className="truncate text-ui font-medium text-ink">{weatherModelInfo(id).name}</span>
                  <span aria-hidden="true" className="relative h-2 rounded-full bg-line-soft">
                    <span
                      className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-base ease-brand motion-reduce:transition-none"
                      style={{ width: `${Math.min(100, (value / top) * 100)}%`, background: windColor(value) }}
                    />
                  </span>
                  <span className="text-right text-ui tabular-nums text-ink">
                    {formatWind(value, windUnit)} {unit}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * How far the models lie apart, hour by hour: a stroke from the lowest to
 * the highest model, a dot at their middle, both in the middle's wind-scale
 * colour. The selected hour is drawn stronger with a faint guide.
 */
function SpreadGraph({
  hours,
  bands,
  top,
  selected,
}: {
  hours: NormalizedForecastHour[];
  bands: (HourBand | null)[];
  top: number;
  selected: number;
}) {
  // Phones: a fixed height under the day. Wide screens: whatever the column
  // leaves between the header and the model list.
  const boxRef = useRef<HTMLDivElement>(null);
  const size = useBoxSize(boxRef);
  return (
    <div ref={boxRef} className="relative h-40 shrink-0 lg:h-auto lg:min-h-24 lg:flex-[1_1_0]">
      {size && <SpreadSvg width={size.width} height={size.height} hours={hours} bands={bands} top={top} selected={selected} />}
    </div>
  );
}

function SpreadSvg({
  width,
  height,
  hours,
  bands,
  top,
  selected,
}: {
  width: number;
  height: number;
  hours: NormalizedForecastHour[];
  bands: (HourBand | null)[];
  top: number;
  selected: number;
}) {
  const x = (i: number) => PAD_L + (i * (width - PAD_L - PAD_R)) / (hours.length - 1);
  const y = (v: number) => height - AXIS_H - (v / top) * (height - AXIS_H - PAD_T);
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="absolute inset-0 block"
      role="img"
      aria-label={t("data.daySpreadAria")}
    >
      {selected >= 0 && (
        <line x1={x(selected)} x2={x(selected)} y1={4} y2={height - AXIS_H} stroke="var(--sw-ink)" strokeOpacity={0.2} />
      )}
      {hours.map((h, i) => {
        const band = bands[i];
        if (!band) return null;
        const tone = windColor(band.mid);
        const isSelected = i === selected;
        return (
          <g key={h.utcKey}>
            {band.high > band.low && (
              <line x1={x(i)} x2={x(i)} y1={y(band.high)} y2={y(band.low)} stroke={tone} strokeWidth={isSelected ? 3 : 2} strokeLinecap="round" />
            )}
            <circle cx={x(i)} cy={y(band.mid)} r={isSelected ? 5 : 3.5} fill={tone} stroke="var(--sw-page)" strokeWidth={1.5} />
          </g>
        );
      })}
      {hours.map((h, i) =>
        h.localHour % 3 === 0 ? (
          <text key={`t-${h.utcKey}`} x={x(i)} y={height - 3} textAnchor="middle" fontSize={10} fill="var(--sw-muted)" className="tabular-nums">
            {h.localTime.slice(0, 2)}
          </text>
        ) : null,
      )}
    </svg>
  );
}

/**
 * "Modelle n von N": opens a small panel with one checkbox per model (name
 * and institute). Same behaviour as the sort panel: ESC closes and returns
 * focus, a click outside closes, focus moves into the panel on open.
 */
function ModelPicker({
  modelIds,
  excluded,
  onChange,
}: {
  modelIds: string[];
  excluded: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panel = usePresence(open, 150);
  const panelId = useId();
  const count = modelIds.filter((id) => !excluded.has(id)).length;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open && panel.mounted) panelRef.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [open, panel.mounted]);

  const toggle = (id: string) => {
    const next = new Set(excluded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 items-center gap-2 rounded-card px-3 text-ui text-ink ring-1 ring-line transition-colors hover:bg-ink/[0.06]"
      >
        {t("data.daySpreadModels")}
        <span className="tabular-nums text-muted">{t("data.daySpreadModelsCount", { count, total: modelIds.length })}</span>
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted">
          <path d="M3 4.5 6 7.5 9 4.5" />
        </svg>
      </button>
      {panel.mounted && (
        <div
          ref={panelRef}
          data-shown={panel.shown}
          id={panelId}
          role="dialog"
          aria-label={t("data.daySpreadModelsPanel")}
          className="swd-drop absolute right-0 z-30 mt-2 w-[280px] rounded-card bg-surface p-2 ring-1 ring-line"
        >
          <div className="flex items-center justify-end gap-4 px-2 pb-1">
            <button type="button" onClick={() => onChange(new Set())} disabled={count === modelIds.length} className="min-h-9 text-ui font-medium text-ink underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline">
              {t("data.daySpreadModelsAll")}
            </button>
            <button type="button" onClick={() => onChange(new Set(modelIds))} disabled={count === 0} className="min-h-9 text-ui font-medium text-ink underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline">
              {t("data.daySpreadModelsNone")}
            </button>
          </div>
          {modelIds.map((id) => {
            const info = weatherModelInfo(id);
            return (
              <Checkbox key={id} layout="row" checked={!excluded.has(id)} onChange={() => toggle(id)} description={info.source || undefined}>
                {info.name}
              </Checkbox>
            );
          })}
        </div>
      )}
    </div>
  );
}
