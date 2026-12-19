import { useMemo } from "react";
import { t } from "i18next";
import type { NormalizedForecastHour } from "../../lib/forecastNormalization";
import { windColor } from "../../lib/windScale";
import { directionName } from "../../lib/spotConditionHints";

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

export interface DayDirectionSummary {
  /** Hours with a wind reading. */
  total: number;
  /** Hours in the most frequent sector. */
  count: number;
  /** Name of the most frequent sector. */
  direction: string;
}

/** Hours per compass sector, and the most frequent one. */
export function dayDirections(hours: NormalizedForecastHour[]) {
  const sectors: number[][] = Array.from({ length: SECTORS }, () => []);
  for (const h of hours) {
    if (h.dir == null || h.wind == null) continue;
    sectors[Math.round((((h.dir % 360) + 360) % 360) / SECTOR_DEG) % SECTORS].push(h.wind);
  }
  const total = sectors.reduce((sum, s) => sum + s.length, 0);
  let main = 0;
  sectors.forEach((s, i) => { if (s.length > sectors[main].length) main = i; });
  const summary: DayDirectionSummary = { total, count: sectors[main].length, direction: directionName(main * SECTOR_DEG) };
  return { sectors, summary };
}

/**
 * A classic wind rose for one day (2026-12-18, canvas idea 1 variant D): one
 * petal per compass sector, as long as the hours the wind came from there,
 * built from one segment per hour in that hour's wind-scale colour — calm
 * hours inside, strong ones outside. Renders nothing without wind readings.
 */
export default function DayDirectionRose({ hours, className = "" }: { hours: NormalizedForecastHour[]; className?: string }) {
  const { sectors, summary } = useMemo(() => dayDirections(hours), [hours]);
  if (summary.total === 0) return null;
  const maxCount = Math.max(1, ...sectors.map((s) => s.length));
  const step = (R - 4) / maxCount;
  return (
    <svg viewBox={`0 0 ${ROSE} ${ROSE}`} className={className} role="img" aria-label={t("data.dayRoseAria")}>
      <circle cx={C} cy={C} r={R} fill="none" stroke="var(--sw-line)" />
      <circle cx={C} cy={C} r={R / 2} fill="none" stroke="var(--sw-line)" strokeDasharray="2 4" />
      {sectors.map((winds, i) =>
        [...winds].sort((a, b) => a - b).map((wind, k) => (
          <path
            key={`${i}-${k}`}
            d={petal(k * step, (k + 1) * step, i * SECTOR_DEG - SECTOR_DEG * 0.4, i * SECTOR_DEG + SECTOR_DEG * 0.4)}
            fill={windColor(wind)}
            stroke="var(--sw-tile, var(--sw-page))"
            strokeWidth={1}
          />
        )),
      )}
      {([[0, "spot.rose.north"], [90, "spot.rose.east"], [180, "spot.rose.south"], [270, "spot.rose.west"]] as const).map(([deg, key]) => {
        const [x, y] = polar(R + 13, deg);
        return (
          <text key={deg} x={x} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--sw-muted)">
            {t(key)}
          </text>
        );
      })}
    </svg>
  );
}
