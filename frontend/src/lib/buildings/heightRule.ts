/**
 * How tall a house is drawn (user decision 2026-12-27, docs/buildings-3d.md).
 *
 * A height from OpenStreetMap wins (OpenFreeMap's `render_height`; 5 m is its
 * stand-in for "nothing tagged" and counts as unknown). Every other house
 * gets its storeys from how densely the place around it is built, so the
 * centre of a town stands taller than its edge and a farm stays low:
 *
 * - D = built-up share of the ground within 100 m of the house,
 *   N = number of houses within 500 m.
 * - Scattered (N < 15) or hardly built (D < 4 %): 1 storey.
 * - Village (15 ≤ N < 400): 2 storeys from D ≥ 12 %, else 1.
 * - Town (N ≥ 400): 3 storeys from D ≥ 25 %, 2 from 12 %, else 1 — so the
 *   edge of a town stays at one storey.
 * - Height = storeys × 3 m + 1 m (roof slab and plinth); flat roofs for now.
 * - A shed under 30 m² is 3 m; a hall over 1,500 m² is one tall storey (6 m)
 *   unless it stands in a town centre.
 *
 * The neighbourhood is read from squares of the same area as the circles
 * (summed-area tables), so the rule costs the same for 100 or 100,000 houses.
 */

export const UNTAGGED_HEIGHT_M = 5;
export const NEAR_RADIUS_M = 100;
export const WIDE_RADIUS_M = 500;
export const STOREY_M = 3;
export const ROOF_M = 1;
const SHED_M2 = 30;
const SHED_M = 3;
const HALL_M2 = 1500;
const HALL_M = 6;
const SCATTERED_N = 15;
const TOWN_N = 400;
const SPARSE_D = 0.04;
const TWO_STOREYS_D = 0.12;
const THREE_STOREYS_D = 0.25;
/** Grid cell of the neighbourhood tables. */
export const CELL_M = 25;

export function storeysFor(density: number, count: number): number {
  if (count < SCATTERED_N || density < SPARSE_D) return 1;
  if (count < TOWN_N) return density >= TWO_STOREYS_D ? 2 : 1;
  return density >= THREE_STOREYS_D ? 3 : density >= TWO_STOREYS_D ? 2 : 1;
}

/** Height of one house without a tagged height. `edge`: a piece cut at a tile edge (its area is not the house's). */
export function estimatedHeight(area: number, density: number, count: number, edge = false): number {
  if (!edge && area < SHED_M2) return SHED_M;
  const storeys = storeysFor(density, count);
  if (!edge && area > HALL_M2 && storeys < 3) return HALL_M;
  return storeys * STOREY_M + ROOF_M;
}

/** One house for the rule: centre in metres on a local plane, area in m². */
export interface HouseInput {
  x: number;
  y: number;
  area: number;
  /** Tagged height in metres, or null. */
  known: number | null;
  edge?: boolean;
}

/** Ground the data covers (loaded tiles), in the same metres: N and D are scaled up where a square reaches past it. */
export interface Coverage {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Covered rectangles (one per loaded tile). */
  rects: { x0: number; y0: number; x1: number; y1: number }[];
}

class SummedArea {
  readonly table: Float64Array;
  constructor(readonly cols: number, readonly rows: number) { this.table = new Float64Array((cols + 1) * (rows + 1)); }
  add(col: number, row: number, value: number) { this.table[(row + 1) * (this.cols + 1) + col + 1] += value; }
  integrate() {
    const w = this.cols + 1, t = this.table;
    for (let r = 1; r <= this.rows; r += 1) for (let c = 1; c <= this.cols; c += 1) t[r * w + c] += t[(r - 1) * w + c] + t[r * w + c - 1] - t[(r - 1) * w + c - 1];
  }
  /** Sum over cells [c0, c1) × [r0, r1), clamped to the grid. */
  sum(c0: number, r0: number, c1: number, r1: number): number {
    c0 = Math.max(0, Math.min(this.cols, c0)); c1 = Math.max(0, Math.min(this.cols, c1));
    r0 = Math.max(0, Math.min(this.rows, r0)); r1 = Math.max(0, Math.min(this.rows, r1));
    const w = this.cols + 1, t = this.table;
    return t[r1 * w + c1] - t[r0 * w + c1] - t[r1 * w + c0] + t[r0 * w + c0];
  }
}

/** Heights in metres for every house, in order (known heights kept). */
export function houseHeights(houses: HouseInput[], coverage: Coverage): Float32Array {
  const out = new Float32Array(houses.length);
  const cols = Math.max(1, Math.ceil((coverage.maxX - coverage.minX) / CELL_M));
  const rows = Math.max(1, Math.ceil((coverage.maxY - coverage.minY) / CELL_M));
  const area = new SummedArea(cols, rows), count = new SummedArea(cols, rows), covered = new SummedArea(cols, rows);
  const cellOf = (v: number, min: number, n: number) => Math.max(0, Math.min(n - 1, Math.floor((v - min) / CELL_M)));
  for (const house of houses) {
    const c = cellOf(house.x, coverage.minX, cols), r = cellOf(house.y, coverage.minY, rows);
    area.add(c, r, house.area);
    count.add(c, r, 1);
  }
  for (const rect of coverage.rects) {
    const c0 = Math.floor((rect.x0 - coverage.minX) / CELL_M), c1 = Math.ceil((rect.x1 - coverage.minX) / CELL_M);
    const r0 = Math.floor((rect.y0 - coverage.minY) / CELL_M), r1 = Math.ceil((rect.y1 - coverage.minY) / CELL_M);
    for (let r = Math.max(0, r0); r < Math.min(rows, r1); r += 1) for (let c = Math.max(0, c0); c < Math.min(cols, c1); c += 1) covered.add(c, r, 1);
  }
  area.integrate(); count.integrate(); covered.integrate();
  // Squares with the circles' areas: side = r·√π.
  const nearHalf = Math.max(1, Math.round((NEAR_RADIUS_M * Math.sqrt(Math.PI)) / CELL_M / 2));
  const wideHalf = Math.max(1, Math.round((WIDE_RADIUS_M * Math.sqrt(Math.PI)) / CELL_M / 2));
  for (let i = 0; i < houses.length; i += 1) {
    const house = houses[i];
    if (house.known !== null) { out[i] = house.known; continue; }
    const c = cellOf(house.x, coverage.minX, cols), r = cellOf(house.y, coverage.minY, rows);
    const nearCells = covered.sum(c - nearHalf, r - nearHalf, c + nearHalf + 1, r + nearHalf + 1);
    const wideCells = covered.sum(c - wideHalf, r - wideHalf, c + wideHalf + 1, r + wideHalf + 1);
    const wideFull = (2 * wideHalf + 1) ** 2;
    const density = nearCells > 0 ? area.sum(c - nearHalf, r - nearHalf, c + nearHalf + 1, r + nearHalf + 1) / (nearCells * CELL_M * CELL_M) : 0;
    const n = wideCells > 0 ? (count.sum(c - wideHalf, r - wideHalf, c + wideHalf + 1, r + wideHalf + 1) * wideFull) / wideCells : 0;
    out[i] = estimatedHeight(house.area, Math.min(1, density), n, house.edge);
  }
  return out;
}
