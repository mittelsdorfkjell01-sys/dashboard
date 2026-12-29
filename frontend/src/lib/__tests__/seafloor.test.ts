import { describe, expect, it } from "vitest";
import { DEFAULT_VIEW, DEPTH_EDGES, groundParts, stepsExpression, tiefseeSteps, type MapGround } from "../mapLook";
import { cropUp, decodeTerrarium, edgeFade, encodeTerrarium, fadeIntoRivers, fitToSea, INLAND_WATER, mergeSeaLand, SEA_WATER, seafloorDataEdge, shapeTerrain, SHALLOW, TERRAIN_LAND_SHARE, terrainMargin } from "../seafloorProtocol";
import { hasSeafloor } from "../mapTileSources";
import { groundStyle } from "../../public-map/mapStyle";
import { setGround, groundsStyle, terrainSourceFor } from "../mapCore";

// Ocean X-Ray & Coastal Depth (2026-12-26): Meeresboden and Wassertiefen.

/** Evaluates a linear `interpolate` over ["elevation"] with string colours: the colour at or just above `h`. */
function colourAt(expression: unknown[], h: number): string {
  const stops = expression.slice(3) as (number | string)[];
  let colour = stops[1] as string;
  for (let i = 0; i < stops.length; i += 2) if ((stops[i] as number) <= h) colour = stops[i + 1] as string;
  return colour;
}

describe("depth steps", () => {
  const colours = Array.from({ length: DEPTH_EDGES.length + 1 }, (_, i) => `#0000${i.toString(16).padStart(2, "0")}`);
  const expression = stepsExpression(colours) as unknown[];

  it("gives each band between two edges one colour", () => {
    expect(colourAt(expression, -1)).toBe(colours[0]);
    expect(colourAt(expression, -3)).toBe(colours[1]);
    expect(colourAt(expression, -15)).toBe(colours[3]);
    expect(colourAt(expression, -150)).toBe(colours[6]);
    expect(colourAt(expression, -4000)).toBe(colours[10]);
  });

  it("keeps land and the coast line itself clear (no light rim)", () => {
    expect(colourAt(expression, 0)).toBe("rgba(0,0,0,0)");
    expect(colourAt(expression, 120)).toBe("rgba(0,0,0,0)");
  });

  it("has stops in rising order, as MapLibre needs", () => {
    const inputs = (expression.slice(3) as (number | string)[]).filter((_, i) => i % 2 === 0) as number[];
    for (let i = 1; i < inputs.length; i++) expect(inputs[i]).toBeGreaterThan(inputs[i - 1]);
  });

  it("darkens the Tiefsee bands with depth", () => {
    const luminance = (c: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(c.slice(i, i + 2), 16), 0);
    const steps = tiefseeSteps();
    expect(steps).toHaveLength(DEPTH_EDGES.length + 1);
    for (let i = 1; i < steps.length; i++) expect(luminance(steps[i])).toBeLessThanOrEqual(luminance(steps[i - 1]));
  });
});

describe("terrarium heights", () => {
  it("round-trips heights to a centimetre", () => {
    const heights = Float32Array.from([-5432.1, -12.34, -0.4, 0, 3.75, 2962]);
    const back = decodeTerrarium(encodeTerrarium(heights));
    heights.forEach((h, i) => expect(Math.abs(back[i] - h)).toBeLessThan(0.01));
  });

  it("scales a coarser tile's quarter up smoothly", () => {
    // A 4×4 ramp; the lower right quarter, doubled.
    const size = 4;
    const parent = Float32Array.from({ length: 16 }, (_, i) => (i % size) * -10);
    const child = cropUp(parent, size, 1, 1, 1);
    expect(child).toHaveLength(16);
    // Every row the same ramp, rising monotonically, inside the quarter's range.
    for (let i = 1; i < size; i++) expect(child[i]).toBeLessThanOrEqual(child[i - 1]);
    expect(Math.max(...child)).toBeLessThanOrEqual(-10);
    expect(Math.min(...child)).toBeGreaterThanOrEqual(-30);
  });

  it("fades the floor into the water over the last 2° before the data ends", () => {
    const edge = seafloorDataEdge();
    // The build covers whole zoom-7 tiles around the bounds; EMODnet stops at 43° E.
    expect(edge[0]).toBeLessThanOrEqual(-32);
    expect(edge[1]).toBeLessThanOrEqual(27);
    expect(edge[2]).toBe(43);
    expect(edge[3]).toBeGreaterThanOrEqual(72);
    expect(edgeFade(-5, 47, edge)).toBe(0);
    expect(edgeFade(edge[0] + 0.001, 40, edge)).toBeGreaterThan(0.99);
    const half = edgeFade(5, edge[1] + 1, edge);
    expect(half).toBeGreaterThan(0.3);
    expect(half).toBeLessThan(0.7);
    expect(edgeFade(5, edge[1] + 2.5, edge)).toBe(0);
    // Just past the edge still covered (the cliff to 0 m), further out not.
    expect(edgeFade(edge[0] - 0.1, 40, edge)).toBe(1);
    expect(edgeFade(edge[0] - 1, 40, edge)).toBe(0);
  });

  it("takes the sea from the depths and the land from the relief", () => {
    const sea = Float32Array.from([-20, -20, -20, 1]);
    const land = Float32Array.from([0, 35, -4, 12]);
    expect([...mergeSeaLand(sea, land, 4)]).toEqual([-20, 35, -20, 12]);
    // A polder (land below sea level, no sea there): land at 0 m, never water.
    expect([...mergeSeaLand(Float32Array.from([0]), Float32Array.from([-5]), 1)]).toEqual([0]);
    expect([...mergeSeaLand(null, Float32Array.from([-5]), 1)]).toEqual([0]);
    expect([...mergeSeaLand(null, null, 2)]).toEqual([0, 0]);
    // A low relief hump over clear sea (off the Landes): the depths win;
    // a low beach at the waterline and a cliff stay land.
    expect([...mergeSeaLand(Float32Array.from([-6, -1, -20]), Float32Array.from([1.5, 1.5, 35]), 3)]).toEqual([-6, 1.5, 35]);
  });

  it("with the map's sea known, keeps the depths at sea and the relief on land, whatever the coarse data says", () => {
    // Sea, sea over a relief hump, a beach the coarse depths reach, a cliff.
    const sea = Float32Array.from([-6, -6, -3, -20]);
    const land = Float32Array.from([0, 1.5, 1.25, 35]);
    const ocean = Uint8Array.from([1, 1, 0, 0]);
    expect([...mergeSeaLand(sea, land, 4, ocean)]).toEqual([-6, -6, 1.25, 35]);
  });
});

describe("cut to the map's coast (2026-12-28, Laboe)", () => {
  // One row of an 8 px tile: sea with depths, sea the data calls dry, the beach, a lake.
  const size = 8;
  const row = (values: number[]) => Float32Array.from(Array.from({ length: size * size }, (_, i) => values[i % size]));
  const mask = (values: number[]) => Uint8Array.from(Array.from({ length: size * size }, (_, i) => values[i % size]));

  it("takes the floor off the beach and out of lakes", () => {
    const heights = row([-8, -4, -2, -1, -3, 2, -2, 5]);
    const ocean = mask([1, 1, 1, 1, 0, 0, 0, 0]);
    const out = fitToSea(heights, ocean, size, 2);
    // x 4 (beach the depths reached) and x 6 (a lake) have no floor any more.
    expect(out[4]).toBe(0);
    expect(out[6]).toBe(0);
    expect(out[5]).toBe(2);
    expect(out[0]).toBe(-8);
  });

  it("gives the sea between the data's coast and the drawn one the shallowest band, so no plain-water strip is left", () => {
    const heights = row([-8, -4, -0.6, 0, 0, 3, 3, 3]);
    const ocean = mask([1, 1, 1, 1, 1, 0, 0, 0]);
    const out = fitToSea(heights, ocean, size, 3);
    expect([out[2], out[3], out[4]]).toEqual([SHALLOW, SHALLOW, SHALLOW]);
    expect(out[1]).toBe(-4);
    expect(out[5]).toBe(3);
  });

  it("leaves sea far from any depth plain (outside the data, gaps)", () => {
    const heights = row([-8, 0, 0, 0, 0, 0, 0, 0]);
    const ocean = mask([1, 1, 1, 1, 1, 1, 1, 1]);
    const out = fitToSea(heights, ocean, size, 2);
    expect(out[2]).toBe(SHALLOW);
    expect(out[3]).toBe(0);
    expect(out[7]).toBe(0);
  });
});

describe("Meeresboden and Wassertiefen in the styles", () => {
  it("opens on Satellit, with the depths off", () => {
    expect(DEFAULT_VIEW).toEqual({ ground: "satellite", globe: false, depths: false });
  });

  it.each<MapGround>(["satellite", "seafloor"])("%s carries the depth layers, shown only with the depths on", (ground) => {
    const visible = (depths: boolean) => groundParts(ground, depths).layers.concat(groundParts(ground, depths).names)
      .filter((layer) => layer.layout?.visibility !== "none").map((layer) => layer.id);
    expect(visible(true)).toContain("depth-line");
    expect(visible(true)).toContain("depth-name");
    expect(visible(false)).not.toContain("depth-line");
  });

  it("puts the seafloor's colours under its relief, the lines and the edge fade, then the 14 % water (2026-12-28; 10 % before)", () => {
    const ids = groundStyle({ ground: "seafloor", globe: false, depths: true }).layers.map((layer) => layer.id);
    const at = (id: string) => ids.indexOf(`sea:${id}`);
    expect(at("water-under")).toBeGreaterThan(-1);
    expect(at("water-under")).toBeLessThan(at("seafloor-steps"));
    expect(at("seafloor-steps")).toBeLessThan(at("seafloor-relief"));
    // Since 2026-12-27 the lines sit under the edge fade, so they fade out with the floor.
    expect(at("seafloor-relief")).toBeLessThan(at("depth-line"));
    expect(at("depth-line")).toBeLessThan(at("seafloor-fade"));
    expect(at("seafloor-fade")).toBeLessThan(at("water-tint"));
    const tint = groundStyle({ ground: "seafloor", globe: false, depths: true }).layers.find((layer) => layer.id === "sea:water-tint");
    expect((tint as { paint: Record<string, unknown> }).paint["fill-opacity"]).toBe(0.14);
  });

  it("smooths the seafloor when the depths are off", () => {
    const layers = groundStyle({ ground: "seafloor", globe: false, depths: false }).layers;
    const shown = (id: string) => layers.find((layer) => layer.id === `sea:${id}`)?.layout?.visibility !== "none";
    expect(shown("seafloor-smooth")).toBe(true);
    expect(shown("seafloor-steps")).toBe(false);
  });

  it("stands each ground on its own heights: land relief, or the seafloor with the land (2026-12-28, one style for both)", () => {
    const style = groundStyle({ ground: "seafloor", globe: false, depths: true });
    expect((style.sources["terrain-sea"] as { tiles: string[]; maxzoom: number }).tiles[0]).toMatch(/^seafloorterrain:/);
    expect((style.sources.terrain as { tiles: string[] }).tiles[0]).toMatch(/mapterhorn/);
    expect(terrainSourceFor("seafloor")).toBe("terrain-sea");
    expect(terrainSourceFor("satellite")).toBe("terrain");
    // Shaped for the eye (G4 + K3); the colours keep the real heights.
    expect((style.sources.seafloor as { tiles: string[] }).tiles[0]).toMatch(/^seafloor:/);
    expect((style.sources["terrain-sea"] as { maxzoom: number }).maxzoom).toBe(12);
    // The colours go deeper than the terrain, to meet the drawn coast.
    expect((style.sources.seafloor as { maxzoom: number }).maxzoom).toBe(14);
  });

  it("on /map shows only the chosen ground, its depths flip in place", () => {
    const style = groundStyle({ ground: "satellite", globe: false, depths: false });
    const visibility = new Map<string, unknown>();
    setGround({ getStyle: () => style, setLayoutProperty: (id, _name, value) => visibility.set(id, value) }, "satellite", true);
    expect(visibility.get("sat:depth-steps")).toBe("visible");
    expect(visibility.get("sat:imagery")).toBe("visible");
    expect(visibility.get("sea:seafloor-steps")).toBe("none");
    // The map's own layers (weather anchor, coastline, water mask) are left alone.
    expect(visibility.has("coastline")).toBe(false);
    expect(visibility.has("swd-water-mask")).toBe(false);
  });

  it("on Spot-Info shows a ground's depth layers only with that ground and the depths on", () => {
    const style = groundsStyle({ ground: "satellite", globe: false, depths: false });
    const visibility = new Map<string, unknown>();
    setGround({ getStyle: () => style, setLayoutProperty: (id, _name, value) => visibility.set(id, value) }, "seafloor", true);
    expect(visibility.get("sea:seafloor-steps")).toBe("visible");
    expect(visibility.get("sea:seafloor-smooth")).toBe("none");
    expect(visibility.get("sat:depth-line")).toBe("none");
  });

  it("knows where the data is (Europe only)", () => {
    expect(hasSeafloor(-9.07, 39.6)).toBe(true); // Nazaré
    expect(hasSeafloor(11.1, 54.45)).toBe(true); // Fehmarn
    expect(hasSeafloor(-70.0, 19.0)).toBe(false); // Cabarete
  });
});

describe("weather on the water surface", () => {
  // A stand-in for the map: project() reads the elevation from `terrain` like MapLibre does.
  function fakeMap(height: number) {
    const terrain = {
      exaggeration: 2,
      getElevationForLngLat: () => height,
      getElevationForLngLatZoom: () => height,
      getMinTileElevationForLngLatZoom: () => height,
    };
    const map = {
      terrain,
      project(this: { terrain: typeof terrain | null }) { return { x: 0, y: this.terrain ? this.terrain.getElevationForLngLat() : 0 }; },
      queryTerrainElevation(this: { terrain: typeof terrain | null }) { return this.terrain ? this.terrain.getElevationForLngLat() : null; },
    };
    return map;
  }

  it("places the weather at 0 m over the seafloor, on the ground over land", async () => {
    const { keepWeatherOnSurface } = await import("../../public-map/mapStyle");
    const sea = fakeMap(-80);
    keepWeatherOnSurface(sea as never);
    expect(sea.project().y).toBe(0);
    expect(sea.queryTerrainElevation()).toBe(0);
    // The map's own terrain is untouched afterwards.
    expect(sea.terrain.getElevationForLngLat()).toBe(-80);
    const land = fakeMap(240);
    keepWeatherOnSurface(land as never);
    expect(land.project().y).toBe(240);
  });

  it("lets the far plane reach the deepest seafloor", async () => {
    const { reachDeepest } = await import("../../public-map/mapStyle");
    const map = fakeMap(-10);
    reachDeepest(map as never);
    expect(map.terrain.getMinTileElevationForLngLatZoom()).toBeLessThanOrEqual(-6000 * 2);
  });
});

describe("the sea's colour fades into rivers (2026-12-28)", () => {
  const size = 8;
  const row = (values: number[]) => Float32Array.from(Array.from({ length: size * size }, (_, i) => values[i % size]));
  const mask = (values: number[]) => Uint8Array.from(Array.from({ length: size * size }, (_, i) => values[i % size]));

  it("lets the river's floor rise from the shallowest band to the dry edge, then stop", () => {
    const heights = row([-6, -5, -4, 0, 0, 0, 0, 0]);
    const water = mask([SEA_WATER, SEA_WATER, SEA_WATER, INLAND_WATER, INLAND_WATER, INLAND_WATER, INLAND_WATER, 0]);
    const out = fadeIntoRivers(heights, water, size, 4);
    expect(out[3]).toBeCloseTo(SHALLOW + (-0.5 - SHALLOW) * 0.25, 6);
    expect(out[3]).toBeLessThan(out[4]);
    expect(out[4]).toBeLessThan(out[5]);
    expect(out[6]).toBe(0); // 4 px from the sea: plain water
    expect(out[7]).toBe(0); // land stays
    expect(out[0]).toBe(-6); // the sea stays
  });

  it("takes the fade from the neighbour tile's sea across the edge", () => {
    const heights = row([0, 0, 0, 0, 0, 0, 0, 0]);
    const water = mask(Array(size).fill(INLAND_WATER));
    const margin = 3, wide = size + 2 * margin;
    const around = new Uint8Array(wide * wide);
    // The neighbour on the left is sea.
    for (let y = 0; y < wide; y++) for (let x = 0; x < margin; x++) around[y * wide + x] = 1;
    const out = fadeIntoRivers(heights, water, size, 3, { mask: around, margin });
    expect(out[0]).toBeCloseTo(SHALLOW + (-0.5 - SHALLOW) / 3, 6);
    expect(out[3]).toBe(0);
    expect(fadeIntoRivers(heights, water, size, 3)[0]).toBe(0);
  });
});

describe("the tilted Karte's shape (2026-12-28, G4 + K3)", () => {
  // A 40-pixel strip at 10 m a pixel: land (x < 20) and sea (x ≥ 20) side by side.
  const size = 40, mpp = 10;
  const strip = (land: number, sea: number) => Float32Array.from({ length: size * size }, (_, i) => (i % size < 20 ? land : sea));
  const row = (out: Float32Array, x: number) => out[20 * size + x];

  it("flattens the land to ×1.3 under the seafloor's ×2, far from the shore", () => {
    const out = shapeTerrain(Float32Array.from({ length: size * size }, () => 100), size, 0, mpp);
    expect(row(out, 20)).toBeCloseTo(100 * TERRAIN_LAND_SHARE, 3);
    expect(TERRAIN_LAND_SHARE).toBeCloseTo(0.65, 5);
  });

  it("keeps the deep seafloor's height far from the shore", () => {
    const out = shapeTerrain(Float32Array.from({ length: size * size }, () => -80), size, 0, mpp);
    expect(row(out, 20)).toBeCloseTo(-80, 3);
  });

  it("ramps the sea's depth in from the shore and rounds the land into it", () => {
    const out = shapeTerrain(strip(10, -50), size, 0, mpp);
    // Just off the shore the sea is shallow, deeper out (the ramp is 200 m = 20 px, the strip is shorter).
    expect(row(out, 21)).toBeGreaterThan(-5);
    expect(row(out, 21)).toBeGreaterThan(row(out, 30));
    expect(row(out, 30)).toBeGreaterThan(row(out, 39));
    // The land sinks towards the water over its last 60 m.
    expect(row(out, 19)).toBeLessThan(row(out, 10));
    expect(row(out, 10)).toBeCloseTo(10 * TERRAIN_LAND_SHARE, 1);
  });

  it("lets a cliff keep half its edge", () => {
    const cliff = shapeTerrain(strip(60, -50), size, 0, mpp), beach = shapeTerrain(strip(20, -50), size, 0, mpp);
    // The shore's last pixel keeps a good part of a cliff, far more than of low land.
    expect(row(cliff, 19) / 60).toBeGreaterThan(0.2);
    expect(row(cliff, 19) / 60).toBeGreaterThan(2 * (row(beach, 19) / 20));
  });

  it("leaves a river's fade above the shallowest band alone", () => {
    const fade = Float32Array.from({ length: size * size }, () => -1);
    const out = shapeTerrain(fade, size, 0, mpp);
    expect(row(out, 20)).toBeGreaterThan(SHALLOW);
    expect(row(out, 20)).toBeLessThan(0);
  });

  it("is the same across a tile edge given the neighbours' margin", () => {
    const margin = terrainMargin(mpp), wide = size + 2 * margin;
    const all = Float32Array.from({ length: wide * 2 * wide }, (_, i) => (i % (wide * 2) < wide ? 10 : -50));
    // Two neighbouring tiles cut from one strip, each with its margin.
    const cut = (left: number) => Float32Array.from({ length: wide * wide }, (_, i) => all[Math.floor(i / wide) * wide * 2 + left + (i % wide)]);
    const a = shapeTerrain(cut(0), wide - 2 * margin, margin, mpp);
    const b = shapeTerrain(cut(size), wide - 2 * margin, margin, mpp);
    const inner = wide - 2 * margin;
    expect(Math.abs(a[5 * inner + inner - 1] - b[5 * inner]) / 50).toBeLessThan(0.2);
  });

  it("needs no margin when a pixel is wider than the shore and the rounding", () => {
    expect(terrainMargin(300)).toBe(1);
    expect(terrainMargin(13)).toBeGreaterThan(15);
  });
});
