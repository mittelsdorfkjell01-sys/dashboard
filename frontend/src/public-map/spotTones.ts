import type { LiveConditionsRead } from "../lib/api";
import { headlineWaveM, headlineWavePeriodS } from "../lib/waveReading";
import type { Spot } from "../lib/types";
import { windColor } from "../lib/windScale";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { sampleTiles, waveReading, windReading } from "./fieldSample";

/**
 * The colour inside each spot's white ring (DESIGN.md, The Spot Mark Rule,
 * 2026-12-26): on Spots and Wind the site's wind colour for the wind at the
 * spot, on Wellen a rough five-step reading of the sea from red to green.
 * Read in the browser from the field tiles the map already loads for its
 * clock hour — no request of its own, so it does not grow with the number of
 * spots. A spot without a value keeps the ink core it had before.
 */

/** The core of a spot without a value: the ink of the plain dot. */
export const NO_TONE = "#1A1F24";

/** Wave power steps, P = 0.49 · H² · T in kW/m, low to high (fixed, user
 *  decision 2026-12-26: no spot properties, no ranking among spots). */
export const WAVE_STEPS: ReadonlyArray<{ below: number; hex: string }> = [
  { below: 1, hex: "#C8483A" },
  { below: 3, hex: "#E0823C" },
  { below: 6, hex: "#E3C341" },
  { below: 12, hex: "#8DB255" },
  { below: Infinity, hex: "#4A8159" },
];

/** Deep-water wave energy flux per metre of crest, kW/m. */
export function wavePower(heightM: number, periodS: number): number {
  return 0.49 * heightM * heightM * periodS;
}

/** The wave step for a sea state; null without both height and period. */
export function waveTone(heightM: number | undefined, periodS: number | undefined): string | null {
  if (heightM === undefined || periodS === undefined || !Number.isFinite(heightM) || !Number.isFinite(periodS)) return null;
  const power = wavePower(Math.max(0, heightM), Math.max(0, periodS));
  return (WAVE_STEPS.find((step) => power < step.below) ?? WAVE_STEPS[WAVE_STEPS.length - 1]).hex;
}

/** Each spot's core colour from the loaded tiles; spots the tiles do not
 *  cover are left out (they keep the ink core). */
export function spotTones(spots: readonly Spot[], tiles: readonly DecodedFieldTile[], product: "wind" | "waves"): Map<string, string> {
  const tones = new Map<string, string>();
  if (!tiles.length) return tones;
  const list = tiles as DecodedFieldTile[];
  for (const spot of spots) {
    if (!spot.coords) continue;
    const values = sampleTiles(list, spot.coords[1], spot.coords[0], true);
    if (product === "waves") {
      const reading = waveReading(values, "total");
      const tone = reading ? waveTone(reading.height, reading.period) : null;
      if (tone) tones.set(spot.id, tone);
    } else {
      const reading = windReading(values);
      if (reading) tones.set(spot.id, windColor(reading.knots));
    }
  }
  return tones;
}

/** The same colours from the spots' point forecasts (`/spots/live`), used
 *  while the map's field is not public (user decision 2026-12-26). */
export function liveTones(live: Iterable<LiveConditionsRead>, product: "wind" | "waves"): Map<string, string> {
  const tones = new Map<string, string>();
  for (const item of live) {
    const current = item.current;
    if (!current) continue;
    if (product === "waves") {
      const height = headlineWaveM(current);
      const period = headlineWavePeriodS(current);
      const tone = height != null && period != null ? waveTone(height, period) : null;
      if (tone) tones.set(item.spot_id, tone);
    } else if (current.wind != null && Number.isFinite(current.wind)) {
      tones.set(item.spot_id, windColor(current.wind));
    }
  }
  return tones;
}

/** Two tone maps hold the same colours. */
export function sameTones(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, tone] of a) if (b.get(id) !== tone) return false;
  return true;
}
