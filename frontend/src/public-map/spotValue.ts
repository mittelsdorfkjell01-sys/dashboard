import type { Spot } from "../lib/types";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import { bearingOf, sampleTiles, waveReading, windReading, type WaveComponent } from "./fieldSample";
import { CALM_KN } from "./ArrowLayer";

/** A spot sits on the beach; the wave model's nearest sea cell may be a few
 *  kilometres out. Look outward in a small ring before giving up — and if
 *  nothing answers, there is no value (missing data is never a zero). */
function waveNear(tiles: DecodedFieldTile[], lon: number, lat: number, component: WaveComponent) {
  const direct = waveReading(sampleTiles(tiles, lon, lat), component);
  if (direct) return direct;
  for (const radius of [0.03, 0.06]) {
    for (let index = 0; index < 8; index += 1) {
      const angle = (index / 8) * Math.PI * 2;
      const found = waveReading(sampleTiles(tiles, lon + Math.cos(angle) * radius * 1.6, lat + Math.sin(angle) * radius), component);
      if (found) return found;
    }
  }
  return null;
}

export type SpotValue =
  | { kind: "wind"; knots: number; bearing: number; calm: boolean }
  | { kind: "waves"; height: number; period?: number; bearing: number };

/** The field's value at a spot — used by the spot list, never drawn on the
 *  map (2026-11-20: the values moved off the map into the card). */
export function spotValue(spot: Spot, tiles: DecodedFieldTile[], mode: ExplorerMode, component: WaveComponent): SpotValue | null {
  if (!spot.coords || !tiles.length || mode === "spots") return null;
  const [lat, lon] = spot.coords;
  if (mode === "wind") {
    const wind = windReading(sampleTiles(tiles, lon, lat));
    return wind ? { kind: "wind", knots: wind.knots, bearing: bearingOf(wind.u, wind.v), calm: wind.knots < CALM_KN } : null;
  }
  const wave = waveNear(tiles, lon, lat, component);
  return wave ? { kind: "waves", height: wave.height, period: wave.period, bearing: bearingOf(wave.dx, wave.dy) } : null;
}
