import type { ForecastHour, WaveComponent } from "./api";

/**
 * Geometry and selection for the Info tab's wind-and-waves rose (2026-12-17).
 *
 * The rose sits over a fixed map of the spot. Each bar points to where the
 * wind or the waves come FROM, its length is the strength:
 *   - wind: a wide light bar to the mean wind, a lighter extension to the
 *     gust; at most two wind directions — the second only when the wind turns
 *     within the next hours;
 *   - waves: narrow dark bars, one for the swell and one for the wind sea.
 * No animation, no arrows: the bars are the whole message.
 */

/** viewBox is 0 0 SIZE SIZE, the spot in the middle. */
export const ROSE_SIZE = 372;
export const ROSE_CENTER = ROSE_SIZE / 2;
/** Bars start outside the spot dot. */
export const ROSE_INNER = 18;
/** Pixels per knot; 10 kn lands on the same ring as 1 m of waves. */
export const ROSE_PX_PER_KN = 4.3;
export const ROSE_PX_PER_M = 43;
/** Ring steps in knots (labels are converted to the visitor's wind unit). */
export const ROSE_RINGS_KN = [10, 20, 30] as const;
/** Longest bar, so a storm stays inside the map. */
export const ROSE_OUTER = 168;

const WIND_HALF_DEG = 9.8;
const WAVE_HALF_DEG = 4.6;
/** The wind counts as turning from this many degrees on. */
export const TURN_MIN_DEG = 45;
/** How far ahead a turn is looked for. */
export const TURN_LOOKAHEAD_HOURS = 6;
/** A turn into a lull is not worth a second bar. */
const TURN_MIN_KN = 5;
/** Waves below this are not drawn. */
const MIN_WAVE_M = 0.1;

export type RoseBarKind = "wind" | "gust" | "swell" | "sea";

export interface RoseBar {
  kind: RoseBarKind;
  /** Direction the wind or waves come from, compass degrees. */
  fromDeg: number;
  /** SVG path of the wedge. */
  d: string;
  /** SVG path of the wedge's outer edge, drawn as a darker rim (2026-12-25). */
  rim: string;
}

export interface RoseWind {
  fromDeg: number;
  kn: number;
  gustKn: number | null;
  /** The ISO time of the hour this wind belongs to. */
  time: string;
}

export interface RoseWave {
  kind: "swell" | "sea";
  fromDeg: number;
  heightM: number;
  periodS: number | null;
}

export interface RoseReading {
  winds: RoseWind[];
  waves: RoseWave[];
}

/** Shortest angle between two compass directions, 0–180. */
export function angleBetween(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 360) % 360);
  return diff > 180 ? 360 - diff : diff;
}

function point(deg: number, r: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [ROSE_CENTER + r * Math.sin(rad), ROSE_CENTER - r * Math.cos(rad)];
}

const fmt = (n: number) => Number(n.toFixed(2));

/** Annular wedge from `rIn` to `rOut`, centred on `deg`, `half` degrees wide each side. */
export function wedgePath(deg: number, rIn: number, rOut: number, half: number): string {
  const [ax, ay] = point(deg - half, rIn);
  const [bx, by] = point(deg - half, rOut);
  const [cx, cy] = point(deg + half, rOut);
  const [dx, dy] = point(deg + half, rIn);
  return `M${fmt(ax)} ${fmt(ay)}L${fmt(bx)} ${fmt(by)}A${fmt(rOut)} ${fmt(rOut)} 0 0 1 ${fmt(cx)} ${fmt(cy)}L${fmt(dx)} ${fmt(dy)}A${fmt(rIn)} ${fmt(rIn)} 0 0 0 ${fmt(ax)} ${fmt(ay)}Z`;
}

/** The outer edge of a wedge alone: the rim that ends a bar. */
export function rimPath(deg: number, rOut: number, half: number): string {
  const [bx, by] = point(deg - half, rOut);
  const [cx, cy] = point(deg + half, rOut);
  return `M${fmt(bx)} ${fmt(by)}A${fmt(rOut)} ${fmt(rOut)} 0 0 1 ${fmt(cx)} ${fmt(cy)}`;
}

const radiusFor = (px: number) => Math.min(ROSE_OUTER, ROSE_INNER + px);

/** Ring radius for a wind speed in knots. */
export const ringRadius = (kn: number) => ROSE_INNER + kn * ROSE_PX_PER_KN;

function componentReading(component: WaveComponent | null | undefined): Omit<RoseWave, "kind"> | null {
  const heightM = component?.significant_height_m;
  const fromDeg = component?.mean_direction_from_deg ?? component?.peak_direction_from_deg;
  if (heightM == null || fromDeg == null) return null;
  return { fromDeg, heightM, periodS: component?.peak_period_s ?? component?.mean_period_s ?? null };
}

function windOf(hour: ForecastHour): RoseWind | null {
  if (hour.dir == null || hour.wind == null || !Number.isFinite(hour.dir) || !Number.isFinite(hour.wind)) return null;
  return { fromDeg: hour.dir, kn: hour.wind, gustKn: hour.gust ?? null, time: hour.time };
}

/**
 * The reading the rose draws: the wind now, a second wind when it turns by at
 * least TURN_MIN_DEG within the next TURN_LOOKAHEAD_HOURS, and the swell and
 * wind sea of the hour now. `hours` starts with the hour now; later hours are
 * optional (the full forecast may not be loaded yet).
 */
export function roseReading(hours: ForecastHour[]): RoseReading | null {
  const now = hours[0];
  if (!now) return null;
  const first = windOf(now);
  if (!first) return null;
  const winds: RoseWind[] = [first];
  const start = Date.parse(now.time);
  for (const hour of hours.slice(1)) {
    const at = Date.parse(hour.time);
    if (Number.isFinite(start) && Number.isFinite(at) && at - start > TURN_LOOKAHEAD_HOURS * 3_600_000) break;
    const next = windOf(hour);
    if (!next || next.kn < TURN_MIN_KN) continue;
    if (angleBetween(next.fromDeg, first.fromDeg) >= TURN_MIN_DEG) {
      winds.push(next);
      break;
    }
  }

  const waves: RoseWave[] = [];
  const swell = componentReading(now.waves?.primary_swell);
  if (swell) waves.push({ kind: "swell", ...swell });
  else if (now.swell != null && now.swell_dir != null) {
    waves.push({ kind: "swell", fromDeg: now.swell_dir, heightM: now.swell, periodS: now.period ?? null });
  }
  const sea = componentReading(now.waves?.wind_sea);
  if (sea) waves.push({ kind: "sea", ...sea });
  return { winds, waves: waves.filter((wave) => wave.heightM >= MIN_WAVE_M) };
}

/** The wedges, back to front: gusts, wind, then the waves on top. */
export function roseBars(reading: RoseReading): RoseBar[] {
  const bars: RoseBar[] = [];
  for (const wind of reading.winds) {
    const rWind = radiusFor(wind.kn * ROSE_PX_PER_KN);
    if (wind.gustKn != null && wind.gustKn > wind.kn) {
      const rGust = radiusFor(wind.gustKn * ROSE_PX_PER_KN);
      if (rGust > rWind + 0.5) bars.push({ kind: "gust", fromDeg: wind.fromDeg, d: wedgePath(wind.fromDeg, rWind, rGust, WIND_HALF_DEG), rim: rimPath(wind.fromDeg, rGust, WIND_HALF_DEG) });
    }
    bars.push({ kind: "wind", fromDeg: wind.fromDeg, d: wedgePath(wind.fromDeg, ROSE_INNER, rWind, WIND_HALF_DEG), rim: rimPath(wind.fromDeg, rWind, WIND_HALF_DEG) });
  }
  for (const wave of reading.waves) {
    const rWave = radiusFor(wave.heightM * ROSE_PX_PER_M);
    bars.push({ kind: wave.kind, fromDeg: wave.fromDeg, d: wedgePath(wave.fromDeg, ROSE_INNER, rWave, WAVE_HALF_DEG), rim: rimPath(wave.fromDeg, rWave, WAVE_HALF_DEG) });
  }
  return bars;
}

export interface RoseValueLabel {
  key: string;
  /** Centre of the label in viewBox units. */
  x: number;
  y: number;
  /** Estimated pill width in viewBox units. */
  width: number;
  text: string;
}

/** Room kept between a label and the viewBox edge. */
const LABEL_EDGE = 6;

/**
 * Figures for the wind bars (2026-12-18): "wind / gust" — or the wind alone
 * without a gust — just past the tip of each wind bar, so the gust can be
 * read off the rose. `format` turns knots into the visitor's wind unit. The
 * label is kept inside the viewBox.
 */
export function roseValueLabels(reading: RoseReading, format: (kn: number) => string): RoseValueLabel[] {
  return reading.winds.map((wind, index) => {
    const gust = wind.gustKn != null && wind.gustKn > wind.kn ? wind.gustKn : null;
    const tip = radiusFor((gust ?? wind.kn) * ROSE_PX_PER_KN);
    const text = gust != null ? `${format(wind.kn)} / ${format(gust)}` : format(wind.kn);
    const width = text.length * 7 + 14;
    const [px, py] = point(wind.fromDeg, Math.min(tip + 16, ROSE_CENTER - 14));
    const x = Math.min(ROSE_SIZE - LABEL_EDGE - width / 2, Math.max(LABEL_EDGE + width / 2, px));
    const y = Math.min(ROSE_SIZE - LABEL_EDGE - 10, Math.max(LABEL_EDGE + 10, py));
    return { key: `wind-${index}`, x, y, width, text };
  });
}
