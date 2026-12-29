import { useMemo } from "react";
import { useSpotForecast } from "../lib/hooks";
import type { Spot } from "../lib/types";
import { headlineWaveFromDeg, headlineWaveM, headlineWavePeriodS } from "../lib/waveReading";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import type { TileHour } from "./ForecastTile";
import { HOUR_MS, spotSourceLabel, type Selection } from "./mapHelpers";
import { usePointForecast } from "./pointForecast";

/**
 * The selected place's forecast for the time strip (wind/waves): the spot's
 * own, or the tapped point's. Split out of PublicMap.tsx on 2026-12-29 (option 43).
 */
export function useTileForecast(mode: ExplorerMode, selection: Selection | null, selectedSpot: Spot | null) {
  const weatherMode = mode !== "spots";
  const selectedPoint = selection?.kind === "point" ? selection : null;
  const { data: spotForecast, loading: spotForecastLoading } = useSpotForecast(weatherMode && selectedSpot ? selectedSpot.id : undefined);
  const pointForecast = usePointForecast(weatherMode && selectedPoint ? selectedPoint : null);
  const tileForecast = selectedSpot ? spotForecast : selectedPoint ? pointForecast.forecast : null;
  const tileLoading = selectedSpot ? spotForecastLoading : pointForecast.loading;
  const tileSource = selectedSpot ? spotSourceLabel(spotForecast?.generated_at) : pointForecast.source;
  // The forecast as the strip draws it: one entry per hour (map clock ms).
  const tileHours = useMemo(() => {
    if (!tileForecast) return undefined;
    const byHour = new Map<number, TileHour>();
    for (const day of tileForecast.days) for (const hour of day.hours) {
      const at = Date.parse(hour.utcKey);
      if (at % HOUR_MS !== 0) continue;
      // Same readings as the Daten tab (lib/waveReading): the total wave's
      // height, period and direction, never borrowed from a partition.
      byHour.set(at, { wind: hour.wind, gust: hour.gust, windFrom: hour.dir, wave: headlineWaveM(hour), period: headlineWavePeriodS(hour), waveFrom: headlineWaveFromDeg(hour) });
    }
    return byHour.size ? byHour : undefined;
  }, [tileForecast]);
  return { selectedPoint, tileHours, tileLoading, tileSource };
}
