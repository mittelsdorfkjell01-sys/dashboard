/**
 * Wind around houses for the map particles (variant "Häuser B Nachlauf,
 * stärker", user decision 2026-12-27, docs/buildings-3d.md). Only the
 * animation — never a forecast number, never the arrows.
 *
 * Each house is its own footprint's box (the long edges' direction, its
 * half length and half width), since 2026-12-28 ("die Umströmung soll
 * komplett um das Objekt stattfinden"; a round body of equal area made a
 * long house that stands across the wind far too thin, so the air turned
 * only after it):
 * - in front and beside it the air goes round it: potential flow round a
 *   cylinder as wide as the box seen by the wind, its distance counted from
 *   the box's front and back (half depth along the wind), faded out by 4
 *   half widths, so the streaks part already before the house;
 * - behind it a wake along the local wind: held back to 10 % of the wind
 *   up to 1.5 × the recirculation length (1.45 H for a cube), recovering to
 *   the full wind by 4.5 × 1.45 H, a little wider downstream;
 * - in the wake the house sheds vortices (2026-12-28, "die Verwirbelung"):
 *   one sway shared by neighbouring streaks, alternating along the wake
 *   every 2.5 house widths (nature's 5, St ≈ 0.2, halved so a vortex pair
 *   fits in the short wake drawn) and travelling with the streaks, so they
 *   curl behind the house instead of each wobbling on its own;
 * - a particle inside a house starts again elsewhere.
 * Neighbouring wakes do not add up: the strongest wins.
 */

export const RECIRCULATION_PER_H = 1.45;
/** Calm core and full wake length, in house heights (1.5 × stronger than the research's). */
export const WAKE_CORE_H = 1.5 * RECIRCULATION_PER_H;
export const WAKE_LENGTH_H = 4.5 * RECIRCULATION_PER_H;
/** In the core the wind keeps this much. */
export const WAKE_KEEP = 0.1;
/** The flow around a house fades out by this many half widths. */
const AROUND_RADII = 4;
/** The box seen by the wind is rounded to an ellipse this much larger, so its corners lie inside. */
const ROUNDING = 1.15;
/** Influence reach is capped (a tower's wake is not followed for a kilometre). */
const MAX_REACH_M = 300;
/** Wavering in the wake, relative to a full lee. */
const WAKE_TURBULENCE = 0.6;
/** Shed vortices: sway (degrees), wavelength in house widths, drift relative to the streaks. */
export const SHEDDING_DEG = 42;
const SHEDDING_WIDTHS = 2.5;
const SHEDDING_DRIFT = 0.8;

/** Packed houses for the field: [mx, my, height, half length, half width, cos, sin] in world mercator units (height too); the angle is the long side's, east = 0, counter-clockwise. */
export const HOUSE_STRIDE = 7;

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

/** The footprint's box from its outer ring (east/north metres or any planar units). */
export interface HouseBox { cx: number; cy: number; halfLength: number; halfWidth: number; angle: number }

/**
 * The oriented box of a ring: the main direction of its edges (each edge
 * weighed by its length, folded to a quarter turn, so the two sides of a
 * rectangle agree), then the extent along and across it.
 */
export function boxOf(ring: readonly (readonly [number, number])[]): HouseBox {
  let sx = 0, sy = 0;
  for (let k = 0; k < ring.length; k += 1) {
    const [x0, y0] = ring[k], [x1, y1] = ring[(k + 1) % ring.length];
    const dx = x1 - x0, dy = y1 - y0, length = Math.hypot(dx, dy);
    if (!length) continue;
    const a = Math.atan2(dy, dx) * 4;
    sx += length * Math.cos(a); sy += length * Math.sin(a);
  }
  const base = Math.atan2(sy, sx) / 4;
  const extent = (angle: number) => {
    const c = Math.cos(angle), s = Math.sin(angle);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of ring) {
      const u = x * c + y * s, v = -x * s + y * c;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    return { c, s, u0, u1, v0, v1 };
  };
  let e = extent(base), angle = base;
  // The long side is the box's length.
  if (e.v1 - e.v0 > e.u1 - e.u0) { angle = base + Math.PI / 2; e = extent(angle); }
  const um = (e.u0 + e.u1) / 2, vm = (e.v0 + e.v1) / 2;
  return { cx: um * e.c - vm * e.s, cy: um * e.s + vm * e.c, halfLength: (e.u1 - e.u0) / 2, halfWidth: (e.v1 - e.v0) / 2, angle };
}

/** Builds the lookup grid (runs in the worker; all arrays transferable). */
export function buildField(houses: Float64Array, cellMercator: number, metresPerMercator: number): BuildingField | null {
  const count = houses.length / HOUSE_STRIDE;
  if (!count) return null;
  const maxReach = MAX_REACH_M / metresPerMercator;
  const reachOf = (i: number) => {
    const o = i * HOUSE_STRIDE, size = Math.hypot(houses[o + 3], houses[o + 4]);
    return Math.min(maxReach, Math.max(AROUND_RADII * ROUNDING * size, WAKE_LENGTH_H * houses[o + 2] + size));
  };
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
  /** Turn (degrees, clockwise +) of the shed vortices here, shared by every streak at this place. */
  sway: number;
  /** The point is inside a house. */
  inside: boolean;
}

export const emptyHouseFlow = (): HouseFlow => ({ u: 0, v: 0, turbulence: 0, sway: 0, inside: false });

/**
 * The wind at world mercator (mx, my) for a wind (u east, v north), changed
 * by the houses around. `travelled`: how far (mercator) the streaks have
 * moved at this wind since the start, so the shed vortices travel with them.
 */
export function aroundHouses(field: BuildingField, mx: number, my: number, u: number, v: number, out: HouseFlow, travelled = 0): HouseFlow {
  out.u = u; out.v = v; out.turbulence = 0; out.sway = 0; out.inside = false;
  const c = Math.floor((mx - field.x0) / field.cell), r = Math.floor((my - field.y0) / field.cell);
  if (c < 0 || r < 0 || c >= field.cols || r >= field.rows) return out;
  const speed = Math.hypot(u, v);
  if (speed < 1e-9) return out;
  const ex = u / speed, ey = v / speed;
  const k = r * field.cols + c;
  const houses = field.houses;
  let keep = 1, du = 0, dv = 0, turbulence = 0, sway = 0, strongest = 0;
  for (let j = field.start[k]; j < field.start[k + 1]; j += 1) {
    const i = field.index[j] * HOUSE_STRIDE;
    // East/north offset from the house (mercator y runs south).
    const px = mx - houses[i], py = houses[i + 1] - my;
    const h = houses[i + 2], length = houses[i + 3], width = houses[i + 4], hc = houses[i + 5], hs = houses[i + 6];
    // Inside the footprint's box?
    const lx = px * hc + py * hs, ly = -px * hs + py * hc;
    if (Math.abs(lx) < length && Math.abs(ly) < width) { out.inside = true; return out; }
    // The box as the wind sees it: half depth along the wind, half width across.
    const cosA = Math.abs(ex * hc + ey * hs), sinA = Math.abs(-ex * hs + ey * hc);
    const depth = (length * cosA + width * sinA) * ROUNDING, across = (length * sinA + width * cosA) * ROUNDING;
    const along = px * ex + py * ey, cross = -px * ey + py * ex;
    // Potential flow round a cylinder of radius `across`, its distance
    // along the wind counted from the box's front (back), squeezed beside it.
    const q = along > depth ? along - depth + across : along < -depth ? along + depth - across : (along * across) / Math.max(depth, 1e-12);
    const d2 = Math.max(q * q + cross * cross, across * across);
    const d = Math.sqrt(d2);
    if (d < AROUND_RADII * across) {
      const fade = Math.min(1, AROUND_RADII - d / across);
      const a2 = across * across, d4 = d2 * d2;
      const pa = -speed * (a2 * (q * q - cross * cross)) / d4 * fade;
      const pc = -speed * (2 * a2 * q * cross) / d4 * fade;
      du += pa * ex - pc * ey;
      dv += pa * ey + pc * ex;
    }
    if (along > 0) {
      const rear = Math.max(0, along - depth);
      const wake = Math.max(WAKE_LENGTH_H * h, 3 * across);
      if (rear < wake) {
        const halfWidth = across * (1 + rear / wake);
        const side = 1 - (cross / halfWidth) ** 2;
        if (side > 0) {
          const core = Math.max(WAKE_CORE_H * h, across);
          const fall = rear <= core ? 1 : 1 - (rear - core) / (wake - core);
          const strength = fall * side;
          keep = Math.min(keep, 1 - (1 - WAKE_KEEP) * strength);
          turbulence = Math.max(turbulence, strength * WAKE_TURBULENCE);
          if (strength > strongest) {
            strongest = strength;
            // Vortices are shed from the house's edges and grow towards the end of the core.
            const grown = Math.min(1, (rear + across) / (core + across));
            const phase = (2 * Math.PI * (rear - SHEDDING_DRIFT * travelled)) / (SHEDDING_WIDTHS * 2 * across);
            sway = Math.sin(phase) * SHEDDING_DEG * fall * Math.sqrt(side) * grown;
          }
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
  out.sway = sway;
  return out;
}
