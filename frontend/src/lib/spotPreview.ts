// A spot the visitor just clicked is usually already on screen as a tile: the
// landing catalogue, a catalogue page or the spot list carry its name, photo,
// region and sports. The spot page shows those at once while the full record
// loads (a cold API takes several seconds), instead of a grey skeleton.

import type { SpotSummary } from "./api";
import { adaptSpot } from "./adapt";
import type { Locale } from "./i18n";
import { resolvedLandingCatalogSeed } from "./landingCatalogSeed";
import { peekPrefix } from "./swr";
import type { Spot } from "./types";

function summaries(value: unknown): SpotSummary[] {
  if (Array.isArray(value)) return value as SpotSummary[];
  if (value && typeof value === "object" && Array.isArray((value as { spots?: unknown }).spots)) {
    return (value as { spots: SpotSummary[] }).spots;
  }
  return [];
}

function matches(spot: SpotSummary, idOrSlug: string): boolean {
  return Boolean(spot && typeof spot === "object" && (spot.slug === idOrSlug || spot.id === idOrSlug));
}

/** The tile data of a spot already loaded on this visit, or null. */
export function findSpotPreview(idOrSlug: string | undefined, locale: Locale = "de"): Spot | null {
  if (!idOrSlug) return null;
  // Cached lists ("spots:landing", catalogue pages, "spots:{query}") first:
  // they are newer than the build's catalogue file.
  const sources: unknown[] = [...peekPrefix("spots:").reverse(), resolvedLandingCatalogSeed()];
  for (const source of sources) {
    const match = summaries(source).find((spot) => matches(spot, idOrSlug));
    if (match) return adaptSpot(match, undefined, locale);
  }
  return null;
}
