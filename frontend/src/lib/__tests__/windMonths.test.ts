import { describe, expect, it } from "vitest";
import type { WindClimatologySection } from "../api";
import { highlightedMonths, monthlyShare } from "../windMonths";

function section(month: number, percent: number, calendarDays: number): WindClimatologySection {
  const metric = { hours: 0, percent: 0, hours_per_day: 0 };
  return {
    month, section: 1, day_start: 1, day_end: "month_end", date_label: "", calendar_days: calendarDays, daylight_hours: 0,
    windows: { "10_15": metric, "15_20": { ...metric, percent }, "20_30": metric, "30_plus": metric },
  };
}

describe("monthlyShare", () => {
  it("weights each section by its days", () => {
    const shares = monthlyShare([section(1, 10, 15), section(1, 40, 16), section(2, 20, 28)]);
    expect(shares[0]).toBeCloseTo((10 * 15 + 40 * 16) / 31, 5);
    expect(shares[1]).toBe(20);
    expect(shares[2]).toBeNull();
  });

  it("copes with no data", () => {
    expect(monthlyShare(undefined)).toEqual(Array(12).fill(null));
  });
});

describe("highlightedMonths", () => {
  it("uses the best season when there is one", () => {
    const season = Array(12).fill(false).map((_, i) => i >= 4 && i <= 8);
    expect(highlightedMonths(Array(12).fill(10), season)).toEqual(season);
  });

  it("otherwise marks the months near the windiest one", () => {
    const shares = [10, 10, 10, 20, 30, 38, 40, 36, 29, 10, 10, null];
    expect(highlightedMonths(shares, null)).toEqual([
      false, false, false, false, true, true, true, true, false, false, false, false,
    ]);
  });
});
