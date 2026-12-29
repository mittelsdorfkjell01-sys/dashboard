import type { LayerSpecification, SourceSpecification } from "maplibre-gl";

/**
 * The floor of the drawn grounds (2026-12-21, "Höhen und Tiefen sollen beim
 * Rauszoomen schon geladen sein"): the sea, worldwide, same-origin and always
 * there. Zooming out no longer waits for the coarse tiles to show where the
 * sea is: warming them was not enough, as MapLibre unpacks a level only once
 * the zoom reaches it. The tiles add the exact coast, lakes and names on top.
 *
 * Built by scripts/build_map_floor.py: the OSM coastline SHRUNK by 3 km
 * towards open water, so its edge never lies on land (only OSM decides where
 * the sea is, 2026-12-03); a GeoJSON source, in memory at every zoom.
 *
 * Until 2026-12-28 the floor also carried the Gelände map's depth tint and
 * its overview; both went with Gelände. A new build gets a new version folder.
 */
const FLOOR = "/map-floor/v2";
export const FLOOR_SEA_URL = `${FLOOR}/sea.json`;

export const FLOOR_SEA = "floor-sea";

export function floorSources(): Record<string, SourceSpecification> {
  return {
    // Coarse enough for the overview it carries; the tiles draw the coast.
    [FLOOR_SEA]: { type: "geojson", data: FLOOR_SEA_URL, maxzoom: 8, tolerance: 0.6, buffer: 16 },
  };
}

/** Goes right under the tiles' own water fill. */
export function floorSeaLayer(water: string): LayerSpecification {
  return { id: FLOOR_SEA, type: "fill", source: FLOOR_SEA, paint: { "fill-color": water, "fill-antialias": false } };
}
