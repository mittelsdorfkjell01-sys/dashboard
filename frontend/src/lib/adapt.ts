// Adapts backend spot/region records into the frontend `Spot`/region shapes the
// presentational components already consume, so the UI didn't need a rewrite —
// only its data source changed (mock files → API).

import type { Spot } from "./types";
import { usableMediaUrl, type Region, type SpotRead, type SpotSummary } from "./api";
import { fromImageRecord } from "./imageCredit";
import { countryName } from "./flags";
import type { Locale } from "./i18n";

export function regionLabel(region?: Region): string {
  if (!region) return "";
  return [region.name, countryName(region.country)].filter(Boolean).join(", ");
}

/** "Kieler Bucht, Deutschland" for a spot, from whichever source has it.
 *
 * The caller may hold the full `Region` record (list views join it), but the
 * single-spot hook does not — it adapts the detail payload on its own. That
 * payload carries `region_name`/`region_country` itself, so falling back to
 * them keeps the label on the one page that always lacked it: the detail page
 * rendered an empty region line for every spot.
 */
function spotRegionLabel(s: SpotSummary | SpotRead, region?: Region): string {
  const joined = regionLabel(region);
  if (joined) return joined;
  const name = s.region_name?.trim();
  const country = s.region_country ? countryName(s.region_country) : "";
  return [name, country].filter(Boolean).join(", ");
}

/** A usable editorial string, or undefined for empty and "n/a". */
function editorialText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text && text.toLowerCase() !== "n/a" ? text : undefined;
}

/** The editorial text in the reader's language.
 *
 * German is the source text; `<key>_en` carries the English version of the same
 * content. A missing translation falls back to German rather than to nothing:
 * a safety notice must never disappear just because it has not been translated.
 */
export function localizedEditorialText(
  editorial: Record<string, unknown> | null | undefined,
  key: "description" | "safety_notice",
  locale: Locale,
): string | undefined {
  const german = editorialText(editorial?.[key]);
  if (locale !== "en") return german;
  return editorialText(editorial?.[`${key}_en`]) ?? german;
}

/** Map a backend spot (+ its region) into the frontend `Spot`. */
export function adaptSpot(
  s: SpotSummary | SpotRead,
  region?: Region,
  locale: Locale = "de",
): Spot {
  const coords: [number, number] | undefined = s.location
    ? [s.location.lat, s.location.lon]
    : undefined;

  const editorial = (s as SpotRead).editorial ?? null;
  const windRange = editorial?.wind_range as
    | [number, number]
    | undefined;
  const typicalWind = Array.isArray(windRange)
    ? Math.round((windRange[0] + windRange[1]) / 2)
    : 0;
  // SpotSummary (list/top endpoints) already carries the derived tile figures;
  // SpotRead (single-spot detail) doesn't, so it falls back to the same
  // wind_range midpoint computed above.
  const summary = s as SpotSummary;
  const description = localizedEditorialText(editorial, "description", locale);
  const safetyNotice = localizedEditorialText(editorial, "safety_notice", locale);

  return {
    id: s.id, // backend UUID — also the route id
    uuid: s.id,
    slug: s.slug,
    name: s.name,
    region: spotRegionLabel(s, region),
    regionId: s.region_id ?? undefined,
    wind: typicalWind,
    description,
    safetyNotice,
    tags: [],
    // Empty string = "no image yet" → the UI renders a branded fallback (never
    // an external placeholder). A real upload fills this in later. Seed rows
    // carry an unreachable `*.local` sentinel host on purpose (see
    // usableMediaUrl) — resolveMediaUrl alone would pass that straight
    // through as a real src and render a broken <img> instead of the
    // fallback.
    image: usableMediaUrl(s.image?.url) ?? "",
    hero: usableMediaUrl(s.image?.url),
    heroFocal: s.image?.focal ?? null,
    heroFocalMobile: s.image?.focal_mobile ?? null,
    heroRotation: s.image?.rotation ?? 0,
    heroWidth: s.image?.width ?? null,
    heroReel: s.image?.hero_reel ?? false,
    // The whole image object travels, so attribution and delivery are derived
    // from one source of truth instead of three loose strings. The old
    // heroSource carried the provider *name* into a prop expecting a URL, so
    // the "Quelle" link never rendered.
    heroCredit: fromImageRecord(s.image),
    heroDelivery: s.image?.delivery,
    coords,
    // Redaktionelle Spot-/Strandausrichtung. Sie ist weder aktuelle
    // Windrichtung noch die fachlich gepflegte Küstennormale.
    facingDeg: s.facing ?? undefined,
    sports: s.sports,
    variantConditions: s.variant_conditions ?? null,
    variants: s.variants ?? [],
    level: s.level,
    bestWindDirections: s.best_wind_directions ?? [],
    waterTypes: s.water_type,
    bottomType: s.bottom_type,
    waterCharacter: s.water_character,
    style: s.style,
    facilities: s.facilities,
    regionName: summary.region_name ?? region?.name,
    regionCountry: summary.region_country ?? region?.country ?? null,
    typicalWindKt: summary.typical_wind_kt ?? (typicalWind || null),
    typicalWaveHeightM: summary.typical_wave_height_m ?? null,
    origin: s.origin ?? "editorial",
    editorialClassification: s.editorial_classification ?? null,
    contributorName: s.contributor_name ?? null,
    windAvailability: summary.wind_availability ?? null,
    mapView:
      editorial?.map_view &&
      Array.isArray(editorial.map_view.center) &&
      typeof editorial.map_view.zoom === "number"
        ? {
            center: editorial.map_view.center as [number, number],
            zoom: editorial.map_view.zoom as number,
          }
        : null,
  };
}

export function adaptSpots(
  spots: (SpotSummary | SpotRead)[],
  regionsById: Map<string, Region>
): Spot[] {
  return spots.map((s) => adaptSpot(s, regionsById.get(s.region_id ?? "")));
}
