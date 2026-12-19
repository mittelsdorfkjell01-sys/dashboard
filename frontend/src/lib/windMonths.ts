import type { WindClimatologySection, WindWindowKey } from "./api";

/**
 * Monthly share of daylight hours in one wind window, from the V2 wind
 * climatology's sections (two or three per month). Each section is weighted by
 * its calendar days, so a short closing section does not count as much as a
 * full half-month. Months without data stay null.
 */
export function monthlyShare(
  sections: WindClimatologySection[] | null | undefined,
  window: WindWindowKey = "15_20",
): (number | null)[] {
  const sum = Array<number>(12).fill(0);
  const days = Array<number>(12).fill(0);
  for (const section of sections ?? []) {
    const index = section.month - 1;
    const percent = section.windows?.[window]?.percent;
    if (index < 0 || index > 11 || percent == null || !Number.isFinite(percent)) continue;
    const weight = section.calendar_days > 0 ? section.calendar_days : 1;
    sum[index] += percent * weight;
    days[index] += weight;
  }
  return sum.map((value, index) => (days[index] > 0 ? value / days[index] : null));
}

/**
 * Which months to set in the accent: the best season when the spot has one,
 * otherwise the months within a quarter of the windiest month. Never more
 * than that — the bars carry the rest.
 */
export function highlightedMonths(shares: (number | null)[], season: boolean[] | null): boolean[] {
  if (season && season.some(Boolean)) return season;
  const max = Math.max(0, ...shares.map((share) => share ?? 0));
  if (max <= 0) return Array<boolean>(12).fill(false);
  return shares.map((share) => share != null && share >= max * 0.75);
}
