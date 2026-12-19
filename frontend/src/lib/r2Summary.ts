import type { ForecastHour, ForecastSummaryRead } from "./api";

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
    const response = await fetch(`https://forecast.surfwinddata.com/v1/${encodeURIComponent(id)}.json`, {
      credentials: "omit", signal: AbortSignal.timeout(1200),
    });
    if (response.ok) return currentR2Summary(await response.json(), id, Date.now());
  } catch {
    // Network failures and incomplete uploads fall back to the public API.
  }
  return null;
}
