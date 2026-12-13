import type { MapPoi, MapPoiCategory } from "../../lib/api";
import { currentLocale, pick } from "../../lib/i18n/locale";

/**
 * One entry per OpenStreetMap category the spot map draws. `minZoom` staggers
 * them like Apple Maps does: what a rider needs first on arrival (the surf
 * school, a place to park) appears before the cafés and bars. Zooms are in
 * MapLibre's 512px convention (one less than the old Leaflet map's numbers).
 */
export const POI_META: Record<MapPoiCategory, {
  label: string;
  /** Lower draws first when two pins compete for the same place. */
  priority: number;
  minZoom: number;
  /** Filled shape of the glyph, 20×20. */
  path: string;
  /** Optional line drawn on top (1.8 wide, round), e.g. the surf school's wave. */
  stroke?: string;
}> = {
  surf_school: {
    get label() { return pick("Surfschule", "Surf school"); }, priority: 0, minZoom: 13.5,
    // Mortarboard over one calm wave line (Welle 1, 2026-12-13).
    path: "M10 2.6 1.6 6.6 10 10.6l6.2-2.95v3.15h1.5V6.6L10 2.6ZM5.2 8.9v2.3c0 1.25 2.15 2.2 4.8 2.2s4.8-.95 4.8-2.2V8.9L10 11.2 5.2 8.9Z",
    stroke: "M2.4 16.6q1.9-2.1 3.8 0t3.8 0t3.8 0t3.8 0",
  },
  parking: {
    get label() { return pick("Parkplatz", "Parking"); }, priority: 1, minZoom: 14,
    path: "M6 3.5h5.2a4 4 0 0 1 0 8H8.6v5H6v-13Zm2.6 2.4v3.3h2.6a1.65 1.65 0 0 0 0-3.3H8.6Z",
  },
  campsite: {
    get label() { return pick("Campingplatz", "Campsite"); }, priority: 2, minZoom: 14,
    path: "M10 2.8 18.2 17H1.8L10 2.8Zm0 7.4L7 17h6l-3-6.8Z",
  },
  restaurant: {
    get label() { return pick("Restaurant", "Restaurant"); }, priority: 3, minZoom: 14.5,
    path: "M4 2.5h1.1v4.3H6V2.5h1.1v4.3H8V2.5h1.1v5.2a2.2 2.2 0 0 1-1.9 2.2v7.6H5.9V9.9A2.2 2.2 0 0 1 4 7.7V2.5Zm11.5 0v15h-1.4v-6h-1.8v-4c0-2.9 1.3-4.6 3.2-5Z",
  },
  cafe: {
    get label() { return pick("Café", "Café"); }, priority: 4, minZoom: 14.5,
    path: "M3.8 5.5h9.4V10a4.7 4.7 0 0 1-9.4 0V5.5Zm9.4 1.3h1.1a2.5 2.5 0 0 1 0 5h-1.5c.2-.5.3-1 .4-1.6h1.1a.9.9 0 0 0 0-1.8h-1.1V6.8ZM2.8 16h12.4v1.8H2.8V16Z",
  },
  bar: {
    get label() { return pick("Bar", "Bar"); }, priority: 5, minZoom: 15,
    path: "M3.2 3.8h13.6L11.1 10.7V15h2.3v1.9H6.6V15h2.3v-4.3L3.2 3.8Z",
  },
};

/** The glyph's inner SVG markup, for map pins and cards alike. */
export function poiGlyphSvg(category: MapPoiCategory): string {
  const { path, stroke } = POI_META[category];
  const line = stroke
    ? `<path d="${stroke}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
    : "";
  return `<svg viewBox="0 0 20 20" focusable="false"><path d="${path}"/>${line}</svg>`;
}

/** POIs are fetched once the closest category could appear. */
export const POI_LOAD_ZOOM = Math.min(...Object.values(POI_META).map((meta) => meta.minZoom));
/** Names under the pins, as in Apple Maps, only once there is room for them. */
export const POI_LABEL_ZOOM = 15.5;

export function poiTitle(poi: Pick<MapPoi, "name" | "category">): string {
  return poi.name || pick(`${POI_META[poi.category].label} ohne Namen`, `${POI_META[poi.category].label} without a name`);
}

const DAY_WORDS: Record<string, string> = {
  Mo: "Mo", Tu: "Di", We: "Mi", Th: "Do", Fr: "Fr", Sa: "Sa", Su: "So",
  PH: "Feiertage", SH: "Schulferien", off: "geschlossen", closed: "geschlossen",
};

// OSM's own day codes are English already; only the words need writing out.
const DAY_WORDS_EN: Record<string, string> = {
  PH: "public holidays", SH: "school holidays", off: "closed", closed: "closed",
};

/**
 * OpenStreetMap opening hours, made readable without reinterpreting them:
 * German day names, one rule per line. Anything the simple form does not
 * cover (seasons, exceptions) stays as mapped. Whether a place is open right
 * now is decided separately and conservatively (openingStatus.ts).
 */
export function readableOpeningHours(raw: string): string[] {
  const words = currentLocale() === "en" ? DAY_WORDS_EN : DAY_WORDS;
  if (raw.trim() === "24/7") return [pick("Rund um die Uhr", "Open 24/7")];
  return raw
    .split(";")
    .map((rule) => rule.trim())
    .filter(Boolean)
    .map((rule) => rule
      .replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|SH|off|closed)\b/g, (word) => words[word] ?? word)
      .replace(/(\p{L}{2})-(\p{L}{2})/gu, "$1–$2")
      .replace(/(\d{2}:\d{2})-(\d{2}:\d{2})/g, "$1–$2")
      .replace(/,(?=\S)/g, ", "));
}
