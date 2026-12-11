/**
 * i18next setup for the public site.
 *
 * Deliberately minimal for now: one bundled language, no detector, no HTTP
 * backend. The site is German-only, and the point of this layer at this stage
 * is *extraction* — getting user-facing copy out of 129 component files and
 * behind keys — not shipping a second language. Translation comes later, and
 * when it does only this file changes:
 *
 *   1. add `locales/en.ts` (same shape as `de`; TypeScript enforces that),
 *   2. register it under `resources`,
 *   3. drive `lng` from PrefsContext, which already owns the persisted display
 *      preferences (units) and syncs them to `app_users.preferences`.
 *
 * Until step 3 exists there is no language switcher, so no Suspense boundary
 * and no `initAsync` dance is needed — `initReactI18next` resolves synchronously
 * with a bundled catalogue, which keeps the existing render tree untouched.
 */
import i18next, { type ParseKeys } from "i18next";
import { initReactI18next } from "react-i18next";

import { de } from "./locales/de";
import { en } from "./locales/en";

export const DEFAULT_LOCALE = "de" as const;
export type Locale = "de" | "en";
export const LOCALE_STORAGE_KEY = "swd.locale";

/** The admin back office stays German by decision, whatever the reader chose. */
export function isAdminPath(): boolean {
  return typeof window !== "undefined" && window.location.pathname.startsWith("/admin");
}

/** The reader's language for the public site: their saved choice, else the browser's. */
export function preferredLocale(): Locale {
  // Unit tests assert the German source copy; jsdom reports "en-US" as the
  // browser language, which would otherwise switch every test to English.
  if (import.meta.env.MODE === "test") return DEFAULT_LOCALE;
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === "de" || saved === "en") return saved;
  } catch {
    // Storage can be unavailable in private browsing; use the browser language.
  }
  return navigator.language.toLowerCase().startsWith("de") ? "de" : "en";
}
const startupLocale: Locale = isAdminPath() ? DEFAULT_LOCALE : preferredLocale();

function updateDocumentTitle(locale: Locale): void {
  if (typeof document === "undefined") return;
  document.title = locale === "en"
    ? "surfwind data · Wind & waves"
    : "surfwind data · Wind & Welle";
}

export const resources = { de: { translation: de }, en: { translation: en } } as const;

void i18next.use(initReactI18next).init({
  resources,
  lng: startupLocale,
  fallbackLng: DEFAULT_LOCALE,
  defaultNS: "translation",
  // German is the source language, so a missing key is a bug in our catalogue,
  // not a missing translation. Surfacing the key itself makes that obvious in
  // development instead of rendering an empty element.
  returnEmptyString: false,
  interpolation: {
    // React escapes interpolated values already; letting i18next escape them
    // too turns "Über uns" into "&#220;ber uns" at render time.
    escapeValue: false,
  },
});

// Node-environment unit tests load this module without a DOM.
if (typeof document !== "undefined") document.documentElement.lang = startupLocale;
updateDocumentTitle(startupLocale);

i18next.on("languageChanged", (language) => {
  const locale: Locale = language === "en" ? "en" : "de";
  if (typeof document !== "undefined") document.documentElement.lang = locale;
  updateDocumentTitle(locale);
  // Entering the admin switches to German for the visit only; the reader's
  // own choice for the public site stays saved.
  if (isAdminPath()) return;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // The in-memory choice still applies for this session.
  }
});

/**
 * Every key the catalogue defines, as a union of string literals.
 *
 * Needed wherever a key is carried in a data structure instead of written at
 * the `t()` call site — a nav table, a shared link list. Typing such a field
 * `string` would quietly switch the compile-time key checking back off for
 * exactly those entries, which are the ones nobody re-reads.
 */
export type TranslationKey = ParseKeys;

/** Leaf keys of the German catalogue whose text needs no `{{value}}`. */
type PlainLeaves<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? T[K] extends `${string}{{${string}` ? never : `${Prefix}${K}`
    : PlainLeaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/**
 * A key that `t(key)` can render without options. i18next 27 checks a key's
 * placeholders even when the key comes from a data structure, so a nav table
 * typed with every key (some need `{{count}}`) no longer type-checks
 * (2026-11-29). Tables that call `t(key)` bare use this type instead.
 */
export type PlainTranslationKey = PlainLeaves<typeof de> & TranslationKey;

export default i18next;
