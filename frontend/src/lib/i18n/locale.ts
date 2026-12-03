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
