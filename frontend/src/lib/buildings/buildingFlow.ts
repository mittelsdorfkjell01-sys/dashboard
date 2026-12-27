/**
 * Wind around houses for the map particles (variant "Häuser B Nachlauf,
 * stärker", user decision 2026-12-27, docs/buildings-3d.md). Only the
 * animation — never a forecast number, never the arrows.
 *
 * Each house is a round obstacle of its own footprint (r = √(area/π)):
 * - in front and beside it the air goes round it (potential flow around a
 *   cylinder, faded out by 4 r);
 * - behind it a wake along the local wind: held back to 10 % of the wind
 *   up to 1.5 × the recirculation length (1.45 H for a cube), recovering to
 *   the full wind by 4.5 × 1.45 H, a little wider downstream, with the same
 *   wavering the lee uses (turbulence);
 * - a particle inside a house starts again elsewhere.
 * Neighbouring wakes do not add up: the strongest wins.
 */

export const RECIRCULATION_PER_H = 1.45;
/** Calm core and full wake length, in house heights (1.5 × stronger than the research's). */
export const WAKE_CORE_H = 1.5 * RECIRCULATION_PER_H;
export const WAKE_LENGTH_H = 4.5 * RECIRCULATION_PER_H;
/** In the core the wind keeps this much. */
export const WAKE_KEEP = 0.1;
/** The flow around a house fades out by this many radii. */
const AROUND_RADII = 4;
/** Influence reach is capped (a tower's wake is not followed for a kilometre). */
const MAX_REACH_M = 300;
/** Wavering in the wake, relative to a full lee. */
const WAKE_TURBULENCE = 0.6;

/** Packed houses for the field: [mx, my, radius, height] in world mercator units (height too). */
export const HOUSE_STRIDE = 4;

export interface BuildingField {
  houses: Float64Array;
  /** Grid over the houses' reach: origin, cell size (mercator), size. */
  x0: number;
  y0: number;
  cell: number;
  cols: number;
  rows: number;
  /** CSR: houses of cell k are index[start[k]…start[k+1]). */
  start: Int32Array;
  index: Int32Array;
}

/** Builds the lookup grid (runs in the worker; all arrays transferable). */
export function buildField(houses: Float64Array, cellMercator: number, metresPerMercator: number): BuildingField | null {
  const count = houses.length / HOUSE_STRIDE;
  if (!count) return null;
  const maxReach = MAX_REACH_M / metresPerMercator;
  const reachOf = (i: number) => Math.min(maxReach, Math.max(AROUND_RADII * houses[i * HOUSE_STRIDE + 2], WAKE_LENGTH_H * houses[i * HOUSE_STRIDE + 3]));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const x = houses[i * HOUSE_STRIDE], y = houses[i * HOUSE_STRIDE + 1], reach = reachOf(i);
    minX = Math.min(minX, x - reach); maxX = Math.max(maxX, x + reach);
    minY = Math.min(minY, y - reach); maxY = Math.max(maxY, y + reach);
  }
  const cols = Math.max(1, Math.ceil((maxX - minX) / cellMercator)), rows = Math.max(1, Math.ceil((maxY - minY) / cellMercator));
  const counts = new Int32Array(cols * rows + 1);
  const each = (i: number, visit: (k: number) => void) => {
    const x = houses[i * HOUSE_STRIDE], y = houses[i * HOUSE_STRIDE + 1], reach = reachOf(i);
    const c0 = Math.max(0, Math.floor((x - reach - minX) / cellMercator)), c1 = Math.min(cols - 1, Math.floor((x + reach - minX) / cellMercator));
    const r0 = Math.max(0, Math.floor((y - reach - minY) / cellMercator)), r1 = Math.min(rows - 1, Math.floor((y + reach - minY) / cellMercator));
    for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) visit(r * cols + c);
  };
  for (let i = 0; i < count; i += 1) each(i, (k) => { counts[k + 1] += 1; });
  for (let k = 1; k <= cols * rows; k += 1) counts[k] += counts[k - 1];
  const index = new Int32Array(counts[cols * rows]);
  const fill = counts.slice(0, cols * rows);
  for (let i = 0; i < count; i += 1) each(i, (k) => { index[fill[k]++] = i; });
  return { houses, x0: minX, y0: minY, cell: cellMercator, cols, rows, start: counts, index };
}

export interface HouseFlow {
  /** Wind east/north after the houses (same units as given). */
  u: number;
  v: number;
  /** 0…1 wavering in a wake. */
  turbulence: number;
  /** The point is inside a house. */
  inside: boolean;
}

/** The wind at world mercator (mx, my) for a wind (u east, v north), changed by the houses around. */
export function aroundHouses(field: BuildingField, mx: number, my: number, u: number, v: number, out: HouseFlow): HouseFlow {
  out.u = u; out.v = v; out.turbulence = 0; out.inside = false;
  const c = Math.floor((mx - field.x0) / field.cell), r = Math.floor((my - field.y0) / field.cell);
  if (c < 0 || r < 0 || c >= field.cols || r >= field.rows) return out;
  const speed = Math.hypot(u, v);
  if (speed < 1e-9) return out;
  const ex = u / speed, ey = v / speed;
  const k = r * field.cols + c;
  const houses = field.houses;
  let keep = 1, du = 0, dv = 0, turbulence = 0;
  for (let j = field.start[k]; j < field.start[k + 1]; j += 1) {
    const i = field.index[j] * HOUSE_STRIDE;
    // East/north offset from the house (mercator y runs south).
    const px = mx - houses[i], py = houses[i + 1] - my;
    const a = houses[i + 2], h = houses[i + 3];
    const d2 = px * px + py * py;
    if (d2 < a * a) { out.inside = true; return out; }
    const along = px * ex + py * ey, cross = -px * ey + py * ex;
    const d = Math.sqrt(d2);
    if (d < AROUND_RADII * a) {
      // Potential flow round a cylinder, in the wind's frame.
      const fade = Math.min(1, AROUND_RADII - d / a);
      const a2 = a * a, d4 = d2 * d2;
      const pa = -speed * (a2 * (along * along - cross * cross)) / d4 * fade;
      const pc = -speed * (2 * a2 * along * cross) / d4 * fade;
      du += pa * ex - pc * ey;
      dv += pa * ey + pc * ex;
    }
    if (along > 0) {
      const length = Math.max(WAKE_LENGTH_H * h, 1.5 * a);
      if (along < length) {
        const halfWidth = a * (1 + along / length);
        const side = 1 - (cross / halfWidth) ** 2;
        if (side > 0) {
          const core = Math.max(WAKE_CORE_H * h, a);
          const depth = along <= core ? 1 : 1 - (along - core) / (length - core);
          const strength = depth * side;
          keep = Math.min(keep, 1 - (1 - WAKE_KEEP) * strength);
          turbulence = Math.max(turbulence, strength * WAKE_TURBULENCE);
        }
      }
    }
  }
  // Going round never adds more than the wind itself.
  const extra = Math.hypot(du, dv);
  if (extra > speed) { du *= speed / extra; dv *= speed / extra; }
  out.u = (u + du) * keep;
  out.v = (v + dv) * keep;
  out.turbulence = turbulence;
  return out;
}
