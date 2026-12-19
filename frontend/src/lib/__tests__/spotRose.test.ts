import { describe, expect, it } from "vitest";
import type { ForecastHour } from "../api";
import { angleBetween, roseBars, roseReading, wedgePath, ROSE_CENTER, ROSE_INNER } from "../spotRose";

function hour(time: string, extra: Partial<ForecastHour> = {}): ForecastHour {
  return {
    time, wind: 18, gust: 24, dir: 250, air: 20, swell: null, period: null, swell_dir: null,
    precip: null, sst: null, ...extra,
  };
}

describe("angleBetween", () => {
  it("takes the short way round", () => {
    expect(angleBetween(350, 10)).toBe(20);
    expect(angleBetween(10, 350)).toBe(20);
    expect(angleBetween(90, 270)).toBe(180);
  });
});

describe("roseReading", () => {
  it("draws one wind when it does not turn", () => {
    const reading = roseReading([
      hour("2026-12-17T12:00:00Z"),
      hour("2026-12-17T13:00:00Z", { dir: 270 }),
    ]);
    expect(reading?.winds).toHaveLength(1);
    expect(reading?.winds[0]).toMatchObject({ fromDeg: 250, kn: 18, gustKn: 24 });
  });

  it("adds a second wind when it turns within the next hours", () => {
    const reading = roseReading([
      hour("2026-12-17T12:00:00Z"),
      hour("2026-12-17T14:00:00Z", { dir: 260 }),
      hour("2026-12-17T16:00:00Z", { dir: 300, wind: 14, gust: 19 }),
      hour("2026-12-17T17:00:00Z", { dir: 330 }),
    ]);
    expect(reading?.winds.map((wind) => wind.fromDeg)).toEqual([250, 300]);
  });

  it("never shows more than two winds and ignores turns too far ahead or into a lull", () => {
    const reading = roseReading([
      hour("2026-12-17T12:00:00Z"),
      hour("2026-12-17T13:00:00Z", { dir: 320, wind: 3 }),
      hour("2026-12-17T20:00:00Z", { dir: 320 }),
    ]);
    expect(reading?.winds).toHaveLength(1);
  });

  it("prefers the swell and wind sea components and drops tiny waves", () => {
    const reading = roseReading([
      hour("2026-12-17T12:00:00Z", {
        swell: 2, swell_dir: 180,
        waves: {
          primary_swell: { significant_height_m: 1.2, mean_direction_from_deg: 235, peak_period_s: 9 },
          wind_sea: { significant_height_m: 0.05, mean_direction_from_deg: 260 },
        },
      }),
    ]);
    expect(reading?.waves).toEqual([{ kind: "swell", fromDeg: 235, heightM: 1.2, periodS: 9 }]);
  });

  it("falls back to the plain swell fields", () => {
    const reading = roseReading([hour("2026-12-17T12:00:00Z", { swell: 0.8, swell_dir: 200, period: 7 })]);
    expect(reading?.waves).toEqual([{ kind: "swell", fromDeg: 200, heightM: 0.8, periodS: 7 }]);
  });

  it("returns nothing without a wind now", () => {
    expect(roseReading([hour("2026-12-17T12:00:00Z", { wind: null })])).toBeNull();
    expect(roseReading([])).toBeNull();
  });
});

describe("roseBars", () => {
  it("puts the gust beyond the wind and the waves last", () => {
    const reading = roseReading([hour("2026-12-17T12:00:00Z", { swell: 1, swell_dir: 235 })])!;
    expect(roseBars(reading).map((bar) => bar.kind)).toEqual(["gust", "wind", "swell"]);
  });

  it("points the bar to where the wind comes from", () => {
    // Wind from the north: the wedge lies above the centre.
    const d = wedgePath(0, ROSE_INNER, 100, 10);
    const ys = [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((match) => Number(match[2]));
    expect(Math.max(...ys)).toBeLessThan(ROSE_CENTER);
  });
});
