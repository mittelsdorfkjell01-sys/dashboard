import { describe, expect, it } from "vitest";
import { seasonMonths } from "../bestSeason";

const filled = (months: boolean[]) => months.flatMap((on, index) => (on ? [index] : []));

describe("seasonMonths", () => {
  it("marks the months a window touches within one year", () => {
    expect(filled(seasonMonths("04-15", "09-30"))).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it("wraps a window across the new year", () => {
    expect(filled(seasonMonths("11-15", "03-10"))).toEqual([0, 1, 2, 10, 11]);
  });

  it("marks a single month for a window inside it", () => {
    expect(filled(seasonMonths("06-05", "06-20"))).toEqual([5]);
  });

  it("marks nothing for malformed dates", () => {
    expect(filled(seasonMonths("xx", "09-30"))).toEqual([]);
  });
});
