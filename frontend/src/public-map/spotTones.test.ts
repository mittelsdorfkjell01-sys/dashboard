import { describe, expect, it } from "vitest";
import { windColor } from "../lib/windScale";
import { overviewBounds } from "./overviewBounds";
import { liveTones, NO_TONE, sameTones, spotTones, WAVE_STEPS, wavePower, waveTone } from "./spotTones";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import type { Spot } from "../lib/types";

describe("waveTone (DESIGN.md, The Spot Mark Rule)", () => {
  it("uses wave power 0.49 · H² · T", () => {
    expect(wavePower(1, 8)).toBeCloseTo(3.92, 2);
  });
  it("steps from red to green at fixed edges", () => {
    const [red, orange, yellow, lightGreen, green] = WAVE_STEPS.map((step) => step.hex);
    expect(waveTone(0.5, 6)).toBe(red); // 0.7 kW/m
    expect(waveTone(0.8, 7)).toBe(orange); // 2.2
    expect(waveTone(1, 8)).toBe(yellow); // 3.9
    expect(waveTone(1.5, 9)).toBe(lightGreen); // 9.9
    expect(waveTone(2, 12)).toBe(green); // 23.5
  });
  it("has no tone without height or period", () => {
    expect(waveTone(undefined, 8)).toBeNull();
    expect(waveTone(1, undefined)).toBeNull();
    expect(waveTone(Number.NaN, 8)).toBeNull();
  });
});

function tile(arrays: Record<string, number>): DecodedFieldTile {
  // One z0 tile, 4×4 cells, every cell the same value.
  const filled = Object.fromEntries(Object.entries(arrays).map(([name, value]) => [name, new Float32Array(16).fill(value)]));
  return { key: "t", header: { z: 0, x: 0, y: 0, width: 4, height: 4, overlap: 0 }, arrays: filled } as unknown as DecodedFieldTile;
}
const spot = (id: string, lat: number, lon: number) => ({ id, coords: [lat, lon] }) as unknown as Spot;

describe("spotTones", () => {
  it("colours a spot with the wind scale for its wind", () => {
    // 5 m/s east + 5 m/s north = 7.07 m/s = 13.7 kn
    const tones = spotTones([spot("a", 10, 10)], [tile({ wind_u: 5, wind_v: 5 })], "wind");
    expect(tones.get("a")).toBe(windColor(13.7));
  });
  it("colours a spot with the wave step on the wave map", () => {
    const tones = spotTones([spot("a", 10, 10)], [tile({ wave_u: 1.5, wave_v: 0, total_wave_height: 1.5, total_wave_period: 9 })], "waves");
    expect(tones.get("a")).toBe(WAVE_STEPS[3].hex);
  });
  it("leaves spots without tiles or coordinates out", () => {
    expect(spotTones([spot("a", 10, 10)], [], "wind").size).toBe(0);
    expect(spotTones([{ id: "b", coords: null } as unknown as Spot], [tile({ wind_u: 1, wind_v: 1 })], "wind").size).toBe(0);
  });
  it("compares tone maps", () => {
    expect(sameTones(new Map([["a", NO_TONE]]), new Map([["a", NO_TONE]]))).toBe(true);
    expect(sameTones(new Map([["a", NO_TONE]]), new Map([["a", "#000000"]]))).toBe(false);
  });
});

describe("overviewBounds", () => {
  it("frames every European spot, the Canaries included", () => {
    const spots = [
      { coords: [54.1, 10.1] }, { coords: [28.4, -16.5] }, { coords: [43.2, 27.9] },
      { coords: [-33.9, 18.4] }, { coords: null },
    ] as Array<{ coords: [number, number] | null }>;
    expect(overviewBounds(spots)).toEqual([[-16.5, 28.4], [27.9, 54.1]]);
  });
  it("has no box without European spots", () => {
    expect(overviewBounds([])).toBeNull();
    expect(overviewBounds([{ coords: [-33.9, 18.4] }])).toBeNull();
  });
});

describe("liveTones", () => {
  const item = (id: string, current: Record<string, unknown>) => ({ spot_id: id, model: "m", time: null, current }) as never;
  it("colours wind from the point forecast in knots and waves by power", () => {
    const wind = liveTones([item("a", { wind: 20 }), item("b", { wind: null })], "wind");
    expect(wind.get("a")).toBe(windColor(20));
    expect(wind.has("b")).toBe(false);
    const waves = liveTones([item("a", { swell: 2, period: 10 }), item("b", { swell: 0.3, period: 4 })], "waves");
    expect(waves.get("a")).toBe(waveTone(2, 10));
    expect(waves.get("b")).toBe(waveTone(0.3, 4));
  });
});
