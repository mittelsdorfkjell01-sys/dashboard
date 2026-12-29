/**
 * The map's tuning register (option 45, 2026-12-29): every value someone
 * chose by eye or by measurement, in one place, with the day it was decided
 * and where the reason is written down. The modules read their value from
 * here; change a value here, with a new date, and say why in the doc.
 *
 * Only decided values belong here — not geometry (EXTENT, earth radius) or
 * buffer layouts, which follow from the code.
 */
export interface Tuning<T> {
  readonly value: T;
  /** The day the value was decided (ISO date). */
  readonly decided: string;
  /** Where the reason is written down (repo path, optionally #anchor). */
  readonly doc: string;
}

const tuning = <T>(value: T, decided: string, doc: string): Tuning<T> => ({ value, decided, doc });

export const TUNING = {
  // --- camera -------------------------------------------------------------------
  /** Close enough for a parking place or a slipway ("sehr nah ranzoomen"; before 13). */
  maxZoom: tuning(18, "2026-12-26", "docs/map-core.md#kamera"),
  /** A tapped or searched spot: close to the beach (N05). */
  spotCloseZoom: tuning(12.5, "2026-12-22", "docs/map-core.md#kamera"),
  /** A map without a shared camera frames Europe's spots, never closer (shared zoom). */
  overviewMaxZoom: tuning(6, "2026-12-27", "docs/map-core.md#kamera"),
  /** Highest tilt: the sky shows from 68.75°, measured; the user's pick (80° and 66.5° before). */
  maxPitch: tuning(65, "2026-12-28", "docs/map-core.md#kamera"),
  /** The land's relief when tilted (Spot-Info's Satellit too). */
  terrainExaggeration: tuning(1.5, "2026-12-23", "docs/map-core.md#kamera"),
  /** Meeresboden stands on the seafloor, twice as high (owner's pick). */
  seafloorExaggeration: tuning(2, "2026-12-26", "docs/ocean-depth.md"),
  /** Names fade as they win or lose their place (before 0: labels blinked). */
  labelFadeMs: tuning(180, "2026-12-02", "docs/map-core.md#kamera"),

  // --- clock --------------------------------------------------------------------
  /** A publication whose last hour is further back is expired, not a forecast. */
  staleAfterHours: tuning(6, "2026-12-25", "docs/map-robustness.md"),

  // --- particles ----------------------------------------------------------------
  /** Screen area (px²) per streak, and the bounds of the count. */
  particleAreaPx: tuning(520, "2026-11-22", "docs/map-performance.md"),
  maxParticles: tuning(1800, "2026-11-22", "docs/map-performance.md"),
  minParticles: tuning(250, "2026-11-22", "docs/map-performance.md"),
  /** Tail length in frames. */
  trailPoints: tuning(22, "2026-11-22", "docs/map-performance.md"),
  /** Coloured streaks: denser, thinner, fainter (the user's draft values). */
  colouredStreaks: tuning({ density: 1.2, widthPx: 0.8, opacity: 0.52 }, "2026-12-28", "docs/map-performance.md"),
  /** In a full lee: waver (°), speed variation, shorter life. */
  lee: tuning({ waverDeg: 38, speedVariation: 0.35, shorterLife: 0.45 }, "2026-12-26", "docs/terrain-flow.md"),
  /** Frame pacing: steady 60, else steady 30, at most every 4th vsync. */
  maxFrameDivisor: tuning(4, "2026-12-28", "docs/map-performance.md"),

  // --- arrows -------------------------------------------------------------------
  /** Arrow length bounds (px). */
  arrowPx: tuning({ min: 14, max: 24 }, "2026-11-22", "docs/map-performance.md"),
  /** Lattice spacing (px): wind 84 (64 covered too much), waves 64 ("beim Rauszoomen mehr Pfeile"). */
  latticePx: tuning({ wind: 84, waves: 64 }, "2026-11-21", "docs/map-performance.md"),

  // --- motion -------------------------------------------------------------------
  /** The island ↔ forecast strip morph ("Ein Zug"). */
  dockMorphMs: tuning(560, "2026-12-25", "DESIGN.md"),
  /** A group's spots travelling out of its disc; the stagger fits them into ~650 ms. */
  bloomTravelMs: tuning(420, "2026-12-11", "DESIGN.md"),
} as const;

export type TuningKey = keyof typeof TUNING;
