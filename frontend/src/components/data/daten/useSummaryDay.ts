import { useMemo } from "react";
import type { NormalizedForecastDay, NormalizedForecastSeries } from "../../../lib/forecastNormalization";
import { spotForecastDayHours } from "../../../lib/spotForecastWindow";
import { useSpotDataScope } from "../../../state/SpotDataScope";

/**
 * The day the Daten-page day view shows: the day of the shared selection,
 * resolved to one that actually carries hourly values (the selection can
 * land on a trend day, which would blank the readouts). TodaySummary and the
 * side column beside it use the same day, so they always tell one day.
 */
export function useSummaryDay(forecast: NormalizedForecastSeries): NormalizedForecastDay | null {
  const { selectedForecast, selectedAtUtc } = useSpotDataScope();
  return useMemo<NormalizedForecastDay | null>(() => {
    const hourly = forecast.days.filter((d) => spotForecastDayHours(d).length >= 2);
    const date = selectedForecast?.localDate;
    return (
      hourly.find((d) => (d.local_date ?? d.date) === date) ??
      hourly.find((d) => d.hours.some((h) => h.utcKey === selectedAtUtc)) ??
      hourly[0] ??
      null
    );
  }, [forecast.days, selectedForecast?.localDate, selectedAtUtc]);
}
