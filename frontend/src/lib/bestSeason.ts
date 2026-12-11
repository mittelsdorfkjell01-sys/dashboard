// Formatting for the V3 wind-climatology "best season" window — shared by the
// detailed Windmonate module (dark Daten page) and the lightweight summary
// lines on the Daten header and Info tab, so the label reads identically
// everywhere without pulling the heavy lazy module into those bundles.

import { currentLocale } from "./i18n/locale";

const MONTHS = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];
const MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Format a V3 best_season month-day range (both "MM-DD" strings) as a German
 *  label, e.g. "15. Juni – 20. September" (or "15.–20. Juni" within one month). */
export function formatMonthDayRange(startDate: string, endDate: string): string {
  const [startMonth, startDay] = startDate.split("-").map(Number);
  const [endMonth, endDay] = endDate.split("-").map(Number);
  if (currentLocale() === "en") {
    // British order without ordinal dots: "15–20 June", "15 June – 20 September".
    if (startMonth === endMonth) return `${startDay}–${endDay} ${MONTHS_EN[startMonth - 1]}`;
    return `${startDay} ${MONTHS_EN[startMonth - 1]} – ${endDay} ${MONTHS_EN[endMonth - 1]}`;
  }
  if (startMonth === endMonth) return `${startDay}.–${endDay}. ${MONTHS[startMonth - 1]}`;
  return `${startDay}. ${MONTHS[startMonth - 1]} – ${endDay}. ${MONTHS[endMonth - 1]}`;
}

/** Which of the twelve months (index 0 = January) a "MM-DD" best-season
 *  window touches, wrapping across the new year (e.g. 11-15 → 03-10 marks
 *  Nov, Dec, Jan, Feb, Mar). Feeds the month strip on the Info tab. */
export function seasonMonths(startDate: string, endDate: string): boolean[] {
  const start = Number(startDate.split("-")[0]) - 1;
  const end = Number(endDate.split("-")[0]) - 1;
  const months = Array<boolean>(12).fill(false);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > 11 || end < 0 || end > 11) {
    return months;
  }
  for (let m = start; ; m = (m + 1) % 12) {
    months[m] = true;
    if (m === end) break;
  }
  return months;
}
