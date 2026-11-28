import { describe, expect, it } from "vitest";
import { houseEase, metricValue, waveTargets } from "../Climatology";
import type { WindClimatologySection } from "../../../lib/api";

const section = {
  section: 1, month: 1, day_start: 1, day_end: 7,
  windows: {
    "10_15": { hours: 0, percent: 0, hours_per_day: 0 },
    "15_20": { hours: 10, percent: 25, hours_per_day: 0.5 },
    "20_30": { hours: 0, percent: Number.NaN, hours_per_day: Number.POSITIVE_INFINITY },
    "30_plus": { hours: 0, percent: 0, hours_per_day: 0 },
  },
} as WindClimatologySection;

describe("Climatology metric hardening", () => {
  it("preserves a real zero so it can render as a visible zero marker", () => {
    expect(metricValue(section, "10_15", "percent")).toBe(0);
    expect(metricValue(section, "10_15", "hours")).toBe(0);
  });

  it("treats invalid metrics as unavailable instead of producing NaN CSS heights", () => {
    expect(metricValue(section, "20_30", "percent")).toBeNull();
    expect(metricValue(section, "20_30", "hours")).toBeNull();
  });
});

describe("Jahresuhr wave", () => {
  it("raises the chosen quarter fully and its two neighbours on each side less", () => {
    const t = waveTargets(10, 48);
    expect(t[10]).toBe(1);
    expect(t[9]).toBe(0.4);
    expect(t[11]).toBe(0.4);
    expect(t[8]).toBe(0.14);
    expect(t[12]).toBe(0.14);
    expect(t.filter((v) => v > 0)).toHaveLength(5);
  });

  it("wraps around the year at January and December", () => {
    const t = waveTargets(0, 48);
    expect(t[47]).toBe(0.4);
    expect(t[46]).toBe(0.14);
    expect(t[1]).toBe(0.4);
  });

  it("leaves everything at rest when nothing is chosen", () => {
    expect(waveTargets(-1, 48).every((v) => v === 0)).toBe(true);
  });

  it("eases on the house curve from 0 to 1 without overshoot", () => {
    expect(houseEase(0)).toBe(0);
    expect(houseEase(1)).toBe(1);
    const mid = houseEase(0.5);
    expect(mid).toBeGreaterThan(0.5);
    expect(mid).toBeLessThan(1);
  });
});
