/**
 * Shared `Intl.DateTimeFormat` instances.
 *
 * Building a formatter is far more expensive than using one: it resolves the
 * locale and the time zone data each time. The forecast normalisation built
 * two per forecast hour, which alone held the main thread for a few hundred
 * milliseconds on every switch to the Daten tab of a phone (2026-12-10).
 * Formatters are immutable, so one per locale + options can serve every call.
 */
const cache = new Map<string, Intl.DateTimeFormat>();

export function dateTimeFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let format = cache.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options);
    cache.set(key, format);
  }
  return format;
}
