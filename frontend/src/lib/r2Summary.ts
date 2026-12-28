import type { AvailabilityStatus, ForecastHour, ForecastSeries, ForecastSummaryRead } from "./api";

/**
 * Static forecast files written by the publisher (app/forecast/r2_summary.py).
 * Same-origin: vercel.json rewrites /forecast-files/* to the public R2 bucket
 * and its CDN caches them (docs/ops/forecast-r2.md), so no CORS and no DNS move.
 */
export const R2_FORECAST_ORIGIN: string =
  // Another origin here needs its host in the CSP connect-src (vercel.json, app/security_headers.py).
  import.meta.env.VITE_FORECAST_FILES_ORIGIN || "/forecast-files";
/** The API serves a snapshot until this long past valid_until (MAX_PUBLIC_STALE). */
const MAX_PUBLIC_STALE_MS = 12 * 3_600_000;
const FORECAST_DAYS = 10;

type SummaryFile = Omit<ForecastSummaryRead, "hour"> & { hours: ForecastHour[] };

export function currentR2Summary(file: SummaryFile, spotId: string, now: number): ForecastSummaryRead | null {
  if (file?.spot_id !== spotId || !(Date.parse(file.valid_until ?? "") > now) ||
      !Array.isArray(file.hours) || !file.generated_at || !file.model || !file.timezone) return null;
  let nearest: ForecastHour | null = null;
  let distance = Infinity;
  for (const hour of file.hours) {
    const source = hour?.provenance;
    if (!source?.valid_at || hour.stale || source.stale || source.source_type !== "forecast" ||
        source.observation_type !== "forecast" || source.availability !== "available") continue;
    const delta = Date.parse(hour.time) - now;
    if (Math.abs(delta) > (source.temporal_resolution_minutes || 60) * 60_000) continue;
    if (Math.abs(delta) < distance || (Math.abs(delta) === distance && delta >= 0)) {
      nearest = hour;
      distance = Math.abs(delta);
    }
  }
  if (!nearest) return null;
  return { spot_id: spotId, model: file.model, generated_at: file.generated_at,
    timezone: file.timezone, valid_until: file.valid_until, hour: nearest };
}

export async function readR2Summary(id: string): Promise<ForecastSummaryRead | null> {
  try {
    const response = await fetch(`${R2_FORECAST_ORIGIN}/v1/${encodeURIComponent(id)}.json`, {
      credentials: "omit", signal: AbortSignal.timeout(1200),
    });
    if (response.ok) return currentR2Summary(await response.json(), id, Date.now());
  } catch {
    // Network failures and incomplete uploads fall back to the public API.
  }
  return null;
}

/**
 * The full forecast file as GET /spots/{id}/forecast would serve it, or null
 * when the API must answer instead: wrong spot, an incomplete product, or
 * older than the API's own stale window (the API then rebuilds the forecast).
 * Mirrors the API's `serve()`: past valid_until the file is marked stale.
 */
export function servableR2Forecast(
  file: ForecastSeries, spotId: string, now: number, days = FORECAST_DAYS,
): ForecastSeries | null {
  const validUntil = Date.parse(file?.valid_until ?? "");
  if (file?.spot_id !== spotId || !Number.isFinite(validUntil) || validUntil + MAX_PUBLIC_STALE_MS < now) return null;
  if (!Array.isArray(file.days) || file.days.length !== FORECAST_DAYS ||
      !file.days.every((day) => day?.detail === "hourly" && Array.isArray(day.hours) && day.hours.length > 0)) return null;
  const stale = Boolean(file.stale) || validUntil <= now;
  const availability = stale && file.availability
    ? Object.fromEntries(Object.entries(file.availability).map(([key, value]) =>
      [key, value === "available" ? "available_stale" : value])) as Record<"atmosphere" | "solar" | "marine", AvailabilityStatus>
    : file.availability;
  return { ...file, days: file.days.slice(0, days), stale, ...(availability ? { availability } : {}) };
}

export async function readR2Forecast(id: string, days?: number): Promise<ForecastSeries | null> {
  try {
    const response = await fetch(`${R2_FORECAST_ORIGIN}/v2/${encodeURIComponent(id)}.json`, {
      credentials: "omit", signal: AbortSignal.timeout(2500),
    });
    if (response.ok) return servableR2Forecast(await response.json(), id, Date.now(), days);
  } catch {
    // Network failures, CORS and incomplete uploads fall back to the public API.
  }
  return null;
}
