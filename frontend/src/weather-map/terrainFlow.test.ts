import { describe, expect, it, vi } from "vitest";
import { decodeTurbulence, fromBearing, sectorBlend, TerrainFlowSource, terrainFlowBaseUrl, tileXY, turnAndScale, TERRAIN_MIN_MAP_ZOOM } from "./terrainFlow";

/** A decoded tile: every pixel the same RGB (alpha 255). */
function solid(r: number, g: number, b: number, size = 256) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i += 1) data.set([r, g, b, 255], i * 4);
  return { size, data };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("terrain flow helpers", () => {
  it("reads the bearing the wind comes from", () => {
    expect(fromBearing(1, 0)).toBeCloseTo(270); // blowing east = from west
    expect(fromBearing(0, -1)).toBeCloseTo(0); // blowing south = from north
    expect(fromBearing(-1, 0)).toBeCloseTo(90);
  });

  it("turns clockwise and scales", () => {
    const [u, v] = turnAndScale(0, 1, 90, 2); // north-going, turned 90° clockwise → east-going
    expect(u).toBeCloseTo(2);
    expect(v).toBeCloseTo(0);
  });

  it("blends the two sectors around a bearing", () => {
    expect(sectorBlend(0)).toEqual([0, 1, 0]);
    const [a, b, w] = sectorBlend(345);
    expect([a, b]).toEqual([11, 0]);
    expect(w).toBeCloseTo(0.5);
  });

  it("reads turbulence and the sea bit from the blue byte (tf2)", () => {
    expect(decodeTurbulence(0)).toEqual({ turbulence: 0, sea: 0 });
    expect(decodeTurbulence(127)).toEqual({ turbulence: 1, sea: 0 });
    expect(decodeTurbulence(128 + 127)).toEqual({ turbulence: 1, sea: 1 });
  });

  it("always asks for the tile format it reads, whatever version the setting names", () => {
    expect(terrainFlowBaseUrl("/api/terrain-flow/tf1")).toBe("/api/terrain-flow/tf2");
    expect(terrainFlowBaseUrl("/api/terrain-flow/")).toBe("/api/terrain-flow/tf2");
    expect(terrainFlowBaseUrl("")).toBeNull();
    expect(terrainFlowBaseUrl(undefined)).toBeNull();
  });

  it("finds the zoom-9 tile of a place", () => {
    const { x, y } = tileXY(-5.6, 36.0); // Tarifa
    expect([x, y]).toEqual([248, 201]);
  });
});

describe("TerrainFlowSource", () => {
  it("answers neutral until a tile arrives, then the tile's response", async () => {
    // speed 1 + 64/254, turn +127/127 × 45° = 45°, turbulence 25/127 on land (tf2).
    const load = vi.fn(async () => solid(192, 255, 25));
    const onTile = vi.fn();
    const source = new TerrainFlowSource("/tf", onTile, load);
    source.setMapZoom(TERRAIN_MIN_MAP_ZOOM + 1);
    expect(source.wind(-5.6, 36, 270)).toEqual({ speed: 1, turnDeg: 0, turbulence: 0, sea: 0 });
    await flush();
    expect(onTile).toHaveBeenCalled();
    const flow = source.wind(-5.6, 36, 270);
    expect(flow.speed).toBeCloseTo(1 + 64 / 254);
    expect(flow.turnDeg).toBeCloseTo(45);
    expect(flow.turbulence).toBeCloseTo(25 / 127);
    expect(flow.sea).toBe(0);
    expect(load).toHaveBeenCalledWith("/tf/wind/9/9/248/201.png");
  });

  it("loads nothing and stays neutral when zoomed out", () => {
    const load = vi.fn(async () => solid(0, 0, 0));
    const source = new TerrainFlowSource("/tf", undefined, load);
    source.setMapZoom(TERRAIN_MIN_MAP_ZOOM - 1);
    expect(source.waves(-5.6, 36, 270)).toBe(1);
    expect(load).not.toHaveBeenCalled();
  });

  it("asks again for a tile whose load failed, instead of keeping it neutral for good (option 3)", async () => {
    let now = 1_000;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    let fail = true;
    const load = vi.fn(async () => { if (fail) throw new Error("network"); return solid(102, 102, 102); });
    const source = new TerrainFlowSource("/tf", undefined, load);
    source.setMapZoom(12);
    source.waves(-5.6, 36, 270);
    await flush();
    const calls = load.mock.calls.length;
    expect(source.waves(-5.6, 36, 270)).toBe(1); // neutral while it rests
    expect(load.mock.calls.length).toBe(calls);
    fail = false;
    now += 11_000;
    source.waves(-5.6, 36, 270);
    await flush();
    expect(source.waves(-5.6, 36, 270)).toBeCloseTo(0.4);
    clock.mockRestore();
  });

  it("damps waves by the tile's exposure, and a neutral 1×1 tile changes nothing", async () => {
    const load = vi.fn(async (url: string) => (url.includes("/waves/") && url.includes("/248/") ? solid(102, 102, 102) : solid(255, 255, 255, 1)));
    const source = new TerrainFlowSource("/tf", undefined, load);
    source.setMapZoom(12);
    source.waves(-5.6, 36, 270);
    source.waves(-4.0, 36, 270);
    await flush();
    expect(source.waves(-5.6, 36, 270)).toBeCloseTo(0.4);
    expect(source.waves(-4.0, 36, 270)).toBe(1);
  });

  it("treats a failed tile as neutral, without asking again", async () => {
    const load = vi.fn(async () => { throw new Error("offline"); });
    const source = new TerrainFlowSource("/tf", undefined, load);
    source.setMapZoom(12);
    source.wind(10, 50, 0);
    await flush();
    expect(source.wind(10, 50, 0).speed).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
