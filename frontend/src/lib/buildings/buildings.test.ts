import { describe, expect, it } from "vitest";
import { aroundHouses, boxOf, buildField, emptyHouseFlow, HOUSE_STRIDE, WAKE_KEEP, type HouseFlow } from "./buildingFlow";
import { roofOverSlope } from "./houses3d";
import { clipRing, heightsFor, tilesCovering, type BuildingTile, type House } from "./buildingTiles";
import { estimatedHeight, houseHeights, storeysFor, type HouseInput } from "./heightRule";

describe("height rule (2026-12-27)", () => {
  it("gives storeys by density and size of the place", () => {
    expect(storeysFor(0.3, 10)).toBe(1); // scattered
    expect(storeysFor(0.02, 900)).toBe(1); // hardly built
    expect(storeysFor(0.1, 100)).toBe(1); // village edge
    expect(storeysFor(0.15, 100)).toBe(2); // village
    expect(storeysFor(0.4, 300)).toBe(2); // dense village stays 2
    expect(storeysFor(0.08, 1000)).toBe(1); // town edge
    expect(storeysFor(0.18, 1000)).toBe(2);
    expect(storeysFor(0.3, 1000)).toBe(3); // town centre
  });

  it("turns storeys into metres, with sheds and halls apart", () => {
    expect(estimatedHeight(120, 0.3, 1000)).toBe(10);
    expect(estimatedHeight(120, 0.15, 100)).toBe(7);
    expect(estimatedHeight(120, 0.01, 5)).toBe(4);
    expect(estimatedHeight(20, 0.3, 1000)).toBe(3); // shed
    expect(estimatedHeight(3000, 0.15, 1000)).toBe(6); // hall
    expect(estimatedHeight(3000, 0.3, 1000)).toBe(10); // a big block in the centre
    expect(estimatedHeight(20, 0.3, 1000, true)).toBe(10); // a cut piece is not a shed
  });

  it("raises a town towards its centre and keeps known heights", () => {
    // A 2 km town: a dense core (houses 15 m apart), sparser out to the edge.
    const houses: HouseInput[] = [];
    for (let x = -1000; x <= 1000; x += 15) {
      for (let y = -1000; y <= 1000; y += 15) {
        const r = Math.hypot(x, y);
        const keep = r < 300 ? 1 : r < 700 ? 0.35 : 0.08;
        if (((x * 7 + y * 13) % 100 + 100) % 100 < keep * 100) houses.push({ x: x + 1500, y: y + 1500, area: r < 300 ? 110 : 80, known: null });
      }
    }
    houses.push({ x: 1500, y: 1500, area: 400, known: 42 });
    const coverage = { minX: 0, minY: 0, maxX: 3000, maxY: 3000, rects: [{ x0: 0, y0: 0, x1: 3000, y1: 3000 }] };
    const heights = houseHeights(houses, coverage);
    const at = (dx: number, dy: number) => {
      let best = 0, bestD = Infinity;
      houses.forEach((h, i) => { const d = Math.hypot(h.x - 1500 - dx, h.y - 1500 - dy); if (h.known === null && d < bestD) { bestD = d; best = i; } });
      return heights[best];
    };
    expect(at(0, 0)).toBe(10);
    expect(at(950, 0)).toBe(4);
    expect(heights[houses.length - 1]).toBe(42);
  });

  it("does not shrink houses near the edge of the loaded ground", () => {
    // A uniform village; the house at the edge of the coverage counts as the middle one.
    const houses: HouseInput[] = [];
    for (let x = 0; x < 600; x += 25) for (let y = 0; y < 1200; y += 25) houses.push({ x, y, area: 120, known: null });
    const coverage = { minX: 0, minY: 0, maxX: 600, maxY: 1200, rects: [{ x0: 0, y0: 0, x1: 600, y1: 1200 }] };
    const heights = houseHeights(houses, coverage);
    const middle = houses.findIndex((h) => h.x === 300 && h.y === 600);
    const edge = houses.findIndex((h) => h.x === 0 && h.y === 600);
    expect(heights[edge]).toBe(heights[middle]);
  });
});

describe("building tiles", () => {
  it("clips a ring to the tile", () => {
    const inside: [number, number][] = [[10, 10], [20, 10], [20, 20], [10, 20]];
    expect(clipRing(inside, 4096)).toEqual(inside);
    const across = clipRing([[4000, 10], [4200, 10], [4200, 20], [4000, 20]], 4096);
    expect(Math.max(...across.map((p) => p[0]))).toBe(4096);
    expect(clipRing([[5000, 10], [5200, 10], [5200, 20]], 4096)).toEqual([]);
  });

  it("counts neighbours in the next tile", () => {
    const house = (x: number, y: number): House => ({ rings: [], mx: x, my: y, area: 120, known: null, base: 0, hidden: false, edge: false, halfLength: 6, halfWidth: 5, angle: 0 });
    const n = 2 ** 14, tx = 8646, ty = 5295;
    const a: BuildingTile = { x: tx, y: ty, extent: 4096, houses: [] };
    const b: BuildingTile = { x: tx + 1, y: ty, extent: 4096, houses: [] };
    // A dense block across the tile edge.
    for (let i = 0; i < 40; i += 1) for (let j = 0; j < 40; j += 1) {
      const mx = (tx + 1 + (i - 20) * 0.006) / n, my = (ty + 0.5 + (j - 20) * 0.006) / n;
      (mx < (tx + 1) / n ? a : b).houses.push(house(mx, my));
    }
    const alone = heightsFor([a]);
    const together = heightsFor([a, b]);
    expect(Math.max(...together[0])).toBeGreaterThanOrEqual(Math.max(...alone[0]));
    expect(together[0].length).toBe(a.houses.length);
  });

  it("finds the tiles of a view and its ring", () => {
    const n = 2 ** 14;
    const view = tilesCovering(100.2 / n, 50.2 / n, 101.5 / n, 50.8 / n);
    expect(view).toEqual([{ x: 100, y: 50 }, { x: 101, y: 50 }]);
    expect(tilesCovering(100.2 / n, 50.2 / n, 101.5 / n, 50.8 / n, 1)).toHaveLength(12);
  });
});

describe("wind round houses (Häuser B, stronger)", () => {
  // One square house, 20 × 20 m, 10 m high, at the origin, in "metres" (one mercator unit = 1 m here).
  const field = buildField(Float64Array.from([0, 0, 10, 10, 10, 1, 0]), 5, 1)!;
  const flow = (east: number, north: number, travelled = 0): HouseFlow => aroundHouses(field, east, -north, 1, 0, emptyHouseFlow(), travelled);

  it("packs seven numbers per house", () => expect(HOUSE_STRIDE).toBe(7));

  it("holds the wind back to 10 % right behind the house and lets it recover", () => {
    expect(flow(15, 0).u).toBeLessThanOrEqual(WAKE_KEEP);
    expect(Math.hypot(flow(18, 0).u, flow(18, 0).v)).toBeLessThan(0.15);
    expect(flow(18, 0).turbulence).toBeGreaterThan(0.4);
    const mid = Math.hypot(flow(45, 0).u, flow(45, 0).v);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.9);
    expect(flow(80, 0).u).toBeCloseTo(1, 2); // past the wake
  });

  it("goes round the house: slower in front, faster at the sides, nothing upwind far off", () => {
    expect(flow(-15, 0).u).toBeLessThan(0.7);
    expect(flow(0, 12).u).toBeGreaterThan(1.3);
    expect(flow(-80, 0).u).toBe(1);
    // Flow turns away from the house in front of it (north of the centreline → north).
    expect(flow(-15, 5).v).toBeGreaterThan(0);
  });

  it("knows when a point is inside a house, by its box", () => {
    expect(flow(9, -9).inside).toBe(true);
    expect(flow(11, 0).inside).toBe(false);
    expect(flow(30, 30).inside).toBe(false);
  });

  it("parts the air before a long house across the wind, not after it", () => {
    // 60 m long north–south, 10 m deep, wind from the west.
    const long = buildField(Float64Array.from([0, 0, 7, 30, 5, 0, 1]), 5, 1)!;
    const at = (east: number, north: number) => aroundHouses(long, east, -north, 1, 0, emptyHouseFlow());
    expect(at(0, 20).inside).toBe(true);
    expect(at(-15, 20).v).toBeGreaterThan(0.25);
    expect(at(-15, -20).v).toBeLessThan(-0.25);
    expect(at(-15, 0).u).toBeLessThan(0.5);
  });

  it("sheds vortices: a sway that alternates along the wake and travels with the streaks", () => {
    const sways = [14, 20, 26, 32, 38, 44, 50, 56].map((east) => flow(east, 2).sway);
    expect(Math.max(...sways)).toBeGreaterThan(8);
    expect(Math.min(...sways)).toBeLessThan(-8);
    expect(flow(-15, 0).sway).toBe(0);
    expect(flow(30, 2, 10).sway).not.toBeCloseTo(flow(30, 2, 0).sway, 3);
  });
});

describe("footprint boxes and slopes", () => {
  it("finds a rotated rectangle's length, width and direction", () => {
    const a = (30 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const ring = ([[-20, -5], [20, -5], [20, 5], [-20, 5]] as const).map(([x, y]) => [100 + x * c - y * s, 50 + x * s + y * c] as [number, number]);
    const box = boxOf(ring);
    expect(box.halfLength).toBeCloseTo(20, 6);
    expect(box.halfWidth).toBeCloseTo(5, 6);
    expect(box.cx).toBeCloseTo(100, 6);
    expect(box.cy).toBeCloseTo(50, 6);
    expect(Math.abs(Math.cos(box.angle - a))).toBeCloseTo(1, 6);
  });

  it("raises a roof on a slope so it clears the highest ground under it", () => {
    expect(roofOverSlope(4, 0, 100, [100, 100.5, 99.5])).toBe(4);
    expect(roofOverSlope(4, 0, 100, [96, 104, 100])).toBeCloseTo(4 + 0.8 * 4, 6);
    expect(roofOverSlope(4, 2, 100, [96, 104])).toBe(4);
    expect(roofOverSlope(7, 0, 100, [])).toBe(7);
  });
});
