import i18next from "i18next";

import type { Locale } from "./index";

/**
 * The language plain functions should render in, read at call time.
 *
 * Components get the language through `useTranslation()`; helpers that build
 * text outside React (label maps, date and number formatting) read it here.
 * The admin back office stays German by decision (see locales/de.ts), and it
 * shares these helpers with the public site, so every `/admin` route answers
 * German whatever the reader picked on the public pages.
 */
export function currentLocale(): Locale {
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/admin")) return "de";
  return i18next.resolvedLanguage === "en" ? "en" : "de";
}

/** BCP 47 tag for `Intl` / `toLocale*String`: British English matches the copy. */
export function intlLocale(): "de-DE" | "en-GB" {
  return currentLocale() === "en" ? "en-GB" : "de-DE";
}

/** Pick the text for the current language from a German/English pair. */
export function pick<T>(de: T, en: T): T {
  return currentLocale() === "en" ? en : de;
}

const MONTHS_DE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"] as const;
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

/** Full month names, January first. */
export function monthNames(): readonly string[] {
  return pick<readonly string[]>(MONTHS_DE, MONTHS_EN);
}

/** Three-letter month labels in capitals ("MÄR" / "MAR"). */
export function monthAbbr(): string[] {
  return monthNames().map((name) => name.slice(0, 3).toUpperCase());
}

/** Two-letter weekday labels, Monday first. */
export function weekdayShort(): readonly string[] {
  return pick<readonly string[]>(["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"], ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]);
}

/** "3. März 2027" / "3 March 2027"; `month0` counts from zero. */
export function dayMonthYear(day: number, month0: number, year: number): string {
  return pick(`${day}. ${monthNames()[month0]} ${year}`, `${day} ${monthNames()[month0]} ${year}`);
}
