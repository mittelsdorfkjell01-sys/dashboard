import { useMemo } from "react";
import { t } from "i18next";
import type { NormalizedForecastHour, NormalizedForecastSeries } from "../../../lib/forecastNormalization";
import { spotForecastDayHours } from "../../../lib/spotForecastWindow";
import { windColor } from "../../../lib/windScale";
import { directionName } from "../../../lib/spotConditionHints";
import { useSpotDataScope, formatWind, windUnitLabel } from "../../../state/SpotDataScope";
import { hasValidSpread } from "../meteogramModel";
import { useSummaryDay } from "./useSummaryDay";

/**
 * The column beside the day view on wide screens (2026-12-18, chosen from the
 * canvas "rechte Spalte": idea 1 variant D and idea 4 variant B). It follows
 * the same day as TodaySummary. On phones it sits under the day band.
 * Facts only — no rating, no traffic light (see "inform, not prescribe").
 */
export default function DaySideColumn({ forecast }: { forecast: NormalizedForecastSeries }) {
  const day = useSummaryDay(forecast);
  const hours = useMemo(() => (day ? spotForecastDayHours(day) : []), [day]);
  if (hours.length < 2) return null;
  return (
    <div className="flex flex-col gap-10">
      <DayWindRose hours={hours} />
      <DayModelSpread hours={hours} />
    </div>
  );
}

function Block({ title, caption, children }: { title: string; caption: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 border-b border-line pb-2">
        <h3 className="text-ui font-medium text-ink">{title}</h3>
        <p className="text-data-caption text-muted">{caption}</p>
      </div>
      {children}
    </section>
  );
}

// ── Wind rose of the day (variant D) ─────────────────────────────────────────

const SECTORS = 16;
const SECTOR_DEG = 360 / SECTORS;
const ROSE = 240;
const C = ROSE / 2;
const R = C - 22;

function polar(radius: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [C + radius * Math.sin(a), C - radius * Math.cos(a)];
}

function petal(r0: number, r1: number, a0: number, a1: number): string {
  const [x0, y0] = polar(r1, a0);
  const [x1, y1] = polar(r1, a1);
  const [x2, y2] = polar(r0, a1);
  const [x3, y3] = polar(r0, a0);
  const f = (n: number) => n.toFixed(1);
  if (r0 <= 0) return `M${C} ${C}L${f(x0)} ${f(y0)}A${r1} ${r1} 0 0 1 ${f(x1)} ${f(y1)}Z`;
  return `M${f(x0)} ${f(y0)}A${r1} ${r1} 0 0 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${r0} ${r0} 0 0 0 ${f(x3)} ${f(y3)}Z`;
}

/**
 * A classic wind rose for one day: one petal per compass sector, as long as
 * the hours the wind came from there, built from one segment per hour in that
 * hour's wind-scale colour — calm hours inside, strong ones outside.
 */
function DayWindRose({ hours }: { hours: NormalizedForecastHour[] }) {
  const { windUnit } = useSpotDataScope();
  const model = useMemo(() => {
    const sectors: number[][] = Array.from({ length: SECTORS }, () => []);
    let strongest: NormalizedForecastHour | null = null;
    for (const h of hours) {
      if (h.dir == null || h.wind == null) continue;
      sectors[Math.round((((h.dir % 360) + 360) % 360) / SECTOR_DEG) % SECTORS].push(h.wind);
      if (!strongest || h.wind > (strongest.wind ?? -1)) strongest = h;
    }
    const total = sectors.reduce((sum, s) => sum + s.length, 0);
    const maxCount = Math.max(1, ...sectors.map((s) => s.length));
    let main = 0;
    sectors.forEach((s, i) => { if (s.length > sectors[main].length) main = i; });
    return { sectors, total, maxCount, main, strongest };
  }, [hours]);

  if (model.total === 0) return null;
  const step = (R - 4) / model.maxCount;
  const strongest = model.strongest;

  return (
    <Block title={t("data.dayRoseTitle")} caption={t("data.dayRoseCaption")}>
      <svg viewBox={`0 0 ${ROSE} ${ROSE}`} className="mx-auto h-auto w-full max-w-[240px]" role="img" aria-label={t("data.dayRoseAria")}>
        <circle cx={C} cy={C} r={R} fill="none" stroke="var(--sw-line)" />
        <circle cx={C} cy={C} r={R / 2} fill="none" stroke="var(--sw-line)" strokeDasharray="2 4" />
        {model.sectors.map((winds, i) =>
          [...winds].sort((a, b) => a - b).map((wind, k) => (
            <path
              key={`${i}-${k}`}
              d={petal(k * step, (k + 1) * step, i * SECTOR_DEG - SECTOR_DEG * 0.4, i * SECTOR_DEG + SECTOR_DEG * 0.4)}
              fill={windColor(wind)}
              stroke="var(--sw-page)"
              strokeWidth={1}
            />
          )),
        )}
        {[0, 90, 180, 270].map((deg) => {
          const [x, y] = polar(R + 13, deg);
          return (
            <text key={deg} x={x} y={y + 4} textAnchor="middle" fontSize={11} fill="var(--sw-muted)" className="tabular-nums">
              {directionName(deg)}
            </text>
          );
        })}
      </svg>
      <p className="text-ui leading-relaxed text-ink">
        {t("data.dayRoseMain", {
          count: model.sectors[model.main].length,
          total: model.total,
          direction: directionName(model.main * SECTOR_DEG),
        })}
        {strongest?.wind != null && strongest.dir != null && (
          <>
            {" "}
            {t("data.dayRoseStrongest", {
              time: strongest.localTime.slice(0, 5),
              value: `${formatWind(strongest.wind, windUnit)} ${windUnitLabel(windUnit)}`,
              direction: directionName(strongest.dir),
            })}
          </>
        )}
      </p>
    </Block>
  );
}

// ── Model spread of the day (variant B) ──────────────────────────────────────

const SW = 380;
const SH = 140;
const PAD_X = 10;
const AXIS_H = 18;

/**
 * How far the weather models lie apart, hour by hour: a stroke from the
 * lowest to the highest model, a dot at their median, both in the median's
 * wind-scale colour. The selected hour carries a faint guide.
 */
function DayModelSpread({ hours }: { hours: NormalizedForecastHour[] }) {
  const { windUnit, selectedAtUtc } = useSpotDataScope();
  const withSpread = hours.filter(hasValidSpread);
  if (withSpread.length < 2) return null;

  const top = Math.max(20, ...withSpread.map((h) => h.wind_spread!.high!));
  const x = (i: number) => PAD_X + (i * (SW - 2 * PAD_X)) / (hours.length - 1);
  const y = (v: number) => SH - AXIS_H - (v / top) * (SH - AXIS_H - 8);

  let widest = withSpread[0];
  for (const h of withSpread) {
    if (h.wind_spread!.high! - h.wind_spread!.low! > widest.wind_spread!.high! - widest.wind_spread!.low!) widest = h;
  }
  const selected = hours.findIndex((h) => h.utcKey === selectedAtUtc);
  const unit = windUnitLabel(windUnit);

  return (
    <Block title={t("data.daySpreadTitle")} caption={t("data.daySpreadCaption")}>
      <svg viewBox={`0 0 ${SW} ${SH}`} className="h-auto w-full" role="img" aria-label={t("data.daySpreadAria")}>
        {selected >= 0 && (
          <line x1={x(selected)} x2={x(selected)} y1={4} y2={SH - AXIS_H} stroke="var(--sw-ink)" strokeOpacity={0.2} />
        )}
        {hours.map((h, i) => {
          if (!hasValidSpread(h)) return null;
          const band = h.wind_spread!;
          const tone = windColor(band.median!);
          const isSelected = i === selected;
          return (
            <g key={h.utcKey}>
              <line x1={x(i)} x2={x(i)} y1={y(band.high!)} y2={y(band.low!)} stroke={tone} strokeWidth={isSelected ? 3 : 2} strokeLinecap="round" />
              <circle cx={x(i)} cy={y(band.median!)} r={isSelected ? 5 : 3.5} fill={tone} stroke="var(--sw-page)" strokeWidth={1.5} />
            </g>
          );
        })}
        {hours.map((h, i) =>
          h.localHour % 3 === 0 ? (
            <text key={`t-${h.utcKey}`} x={x(i)} y={SH - 3} textAnchor="middle" fontSize={10} fill="var(--sw-muted)" className="tabular-nums">
              {h.localTime.slice(0, 2)}
            </text>
          ) : null,
        )}
      </svg>
      <p className="text-ui leading-relaxed text-ink">
        {t("data.daySpreadWidest", {
          time: widest.localTime.slice(0, 5),
          low: formatWind(widest.wind_spread!.low!, windUnit),
          high: formatWind(widest.wind_spread!.high!, windUnit),
          unit,
          count: widest.wind_spread!.n,
        })}
      </p>
    </Block>
  );
}
