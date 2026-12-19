import { useMemo } from "react";
import { t } from "i18next";
import type { NormalizedForecastHour, NormalizedForecastSeries } from "../../../lib/forecastNormalization";
import { spotForecastDayHours } from "../../../lib/spotForecastWindow";
import { windColor } from "../../../lib/windScale";
import { useSpotDataScope, formatWind, windUnitLabel } from "../../../state/SpotDataScope";
import { hasValidSpread } from "../meteogramModel";
import { useSummaryDay } from "./useSummaryDay";

/**
 * The column beside the day view on wide screens, under it on phones. Since
 * 2026-12-18 (second round) only the model spread: a title, the selected
 * hour with its spread in the wind unit, the graph — no prose, no model
 * count. The day's wind rose moved to the Info tab's rose tile.
 */
export default function DaySideColumn({ forecast }: { forecast: NormalizedForecastSeries }) {
  const day = useSummaryDay(forecast);
  const hours = useMemo(() => (day ? spotForecastDayHours(day) : []), [day]);
  if (hours.length < 2) return null;
  return <DayModelSpread hours={hours} />;
}

const SW = 380;
const SH = 140;
const PAD_X = 10;
const AXIS_H = 18;

/**
 * How far the weather models lie apart, hour by hour: a stroke from the
 * lowest to the highest model, a dot at their median, both in the median's
 * wind-scale colour. The selected hour is drawn stronger with a faint guide.
 */
function DayModelSpread({ hours }: { hours: NormalizedForecastHour[] }) {
  const { windUnit, selectedAtUtc } = useSpotDataScope();
  const withSpread = hours.filter(hasValidSpread);
  if (withSpread.length < 2) return null;

  const top = Math.max(20, ...withSpread.map((h) => h.wind_spread!.high!));
  const x = (i: number) => PAD_X + (i * (SW - 2 * PAD_X)) / (hours.length - 1);
  const y = (v: number) => SH - AXIS_H - (v / top) * (SH - AXIS_H - 8);

  const selected = hours.findIndex((h) => h.utcKey === selectedAtUtc);
  // The reading follows the selection; off this day, the day's middle hour.
  const shown = (selected >= 0 && hasValidSpread(hours[selected]) ? hours[selected] : null)
    ?? withSpread[Math.floor(withSpread.length / 2)];
  const band = shown.wind_spread!;

  return (
    <section aria-label={t("data.daySpreadTitle")} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4 border-b border-line pb-2">
        <h3 className="text-ui font-medium text-ink">{t("data.daySpreadTitle")}</h3>
        <p className="text-ui tabular-nums text-muted" aria-live="polite">
          {t("data.daySpreadAt", { time: shown.localTime.slice(0, 5) })}{" "}
          <span className="font-medium text-ink">
            {formatWind(band.low!, windUnit)}–{formatWind(band.high!, windUnit)} {windUnitLabel(windUnit)}
          </span>
        </p>
      </div>
      <svg viewBox={`0 0 ${SW} ${SH}`} className="h-auto w-full" role="img" aria-label={t("data.daySpreadAria")}>
        {selected >= 0 && (
          <line x1={x(selected)} x2={x(selected)} y1={4} y2={SH - AXIS_H} stroke="var(--sw-ink)" strokeOpacity={0.2} />
        )}
        {hours.map((h, i) => {
          if (!hasValidSpread(h)) return null;
          const spread = h.wind_spread!;
          const tone = windColor(spread.median!);
          const isSelected = i === selected;
          return (
            <g key={h.utcKey}>
              <line x1={x(i)} x2={x(i)} y1={y(spread.high!)} y2={y(spread.low!)} stroke={tone} strokeWidth={isSelected ? 3 : 2} strokeLinecap="round" />
              <circle cx={x(i)} cy={y(spread.median!)} r={isSelected ? 5 : 3.5} fill={tone} stroke="var(--sw-page)" strokeWidth={1.5} />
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
    </section>
  );
}
