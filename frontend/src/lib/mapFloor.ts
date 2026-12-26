import type { ExpressionSpecification, LayerSpecification, SourceSpecification } from "maplibre-gl";
import type { MapTheme } from "./mapTheme";

/**
 * The floor of the drawn maps (2026-12-21, "Höhen und Tiefen sollen beim
 * Rauszoomen schon geladen sein"): the sea and the deep water, worldwide,
 * same-origin and always there. Zooming out no longer waits for the heavy
 * coarse tiles to show where the sea is: warming them was not enough, as
 * MapLibre unpacks a level only once the zoom reaches it. The tiles add the
 * exact coast, lakes, shallows and names on top.
 *
 * Built by scripts/build_map_floor.py:
 * - the sea is the OSM coastline SHRUNK by 3 km towards open water, so its
 *   edge never lies on land (only OSM decides where the sea is, 2026-12-03);
 *   a GeoJSON source, in memory at every zoom;
 * - the depth is baked in both map themes' SEA_DEPTH colours (lib/mapLook.ts), deep water only
 *   (clear from -100 m: the tiled tint is opaque there and covers it), cut
 *   by the same sea, and drawn only while that tint is at full strength. Its tiles stop at level 4: zoomed in, MapLibre keeps the
 *   one coarse tile under the view, which already covers the way out.
 * - the overview (2026-12-24, "die Karte soll so fertig geladen sein wie
 *   ganz rausgezoomt, sodass man die Tiefen gut sieht"): the WHOLE depth
 *   tint baked to level 5. Up to zoom 5 it is the only depth on the map, so
 *   opening it waits on none of the slow, heavy S3 depth tiles (measured:
 *   ~5.7 MB, up to 3 s a tile on a 4G link); the tiled tint takes over by
 *   zoom 5.75, cross-faded, and adds the detail from there.
 * A new build gets a new version folder here and there.
 */

// v2 (2026-12-25): the Gelände map's sea colours, named by the map theme.
const FLOOR = "/map-floor/v2";
export const FLOOR_SEA_URL = `${FLOOR}/sea.json`;
export const floorDepthUrl = (theme: MapTheme) => `${FLOOR}/depth-${theme}/{z}/{x}/{y}.webp`;
export const FLOOR_DEPTH_MAXZOOM = 4;
export const floorOverviewUrl = (theme: MapTheme) => `${FLOOR}/overview-${theme}/{z}/{x}/{y}.webp`;
export const FLOOR_OVERVIEW_MAXZOOM = 5;

export const FLOOR_SEA = "floor-sea";
export const FLOOR_DEPTH = "floor-depth";
export const FLOOR_OVERVIEW = "floor-overview";

/** The overview alone up to this map zoom; the tiled depth starts here. */
export const TILED_DEPTH_FROM = 5;
/** …and has taken over completely from here on. */
const TILED_DEPTH_FULL = 5.75;
/** The tiled tint's strength: in from the overview, out again between zoom
 *  7 and 10, where its coarse blocks would show (2026-12-03). */
export const TILED_DEPTH_OPACITY: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], TILED_DEPTH_FROM, 0, TILED_DEPTH_FULL, 1, 7, 1, 10, 0];

export function floorSources(theme: MapTheme): Record<string, SourceSpecification> {
  return {
    // Coarse enough for the overview it carries; the tiles draw the coast.
    [FLOOR_SEA]: { type: "geojson", data: FLOOR_SEA_URL, maxzoom: 8, tolerance: 0.6, buffer: 16 },
    [FLOOR_DEPTH]: { type: "raster", tiles: [floorDepthUrl(theme)], tileSize: 256, maxzoom: FLOOR_DEPTH_MAXZOOM },
    [FLOOR_OVERVIEW]: { type: "raster", tiles: [floorOverviewUrl(theme)], tileSize: 256, maxzoom: FLOOR_OVERVIEW_MAXZOOM },
  };
}

/** Goes right under the tiles' own water fill. */
export function floorSeaLayer(water: string): LayerSpecification {
  return { id: FLOOR_SEA, type: "fill", source: FLOOR_SEA, paint: { "fill-color": water, "fill-antialias": false } };
}

/** The tiled tint fades out from this map zoom (SEA_DEPTH_OPACITY 7 → 10);
 *  where it is not opaque the floor would show through it. */
const FLOOR_DEPTH_UNTIL = 7;

/** Goes right under the tiled depth tint. */
export function floorDepthLayer(): LayerSpecification {
  return {
    id: FLOOR_DEPTH, type: "raster", source: FLOOR_DEPTH, maxzoom: FLOOR_DEPTH_UNTIL,
    paint: { "raster-fade-duration": 0, "raster-resampling": "linear" },
  };
}

/** Goes right under the tiled depth tint, over the deep water: the depth of
 *  the overview, handing over to the tiled tint between zoom 5 and 5.75. */
export function floorOverviewLayer(): LayerSpecification {
  return {
    id: FLOOR_OVERVIEW, type: "raster", source: FLOOR_OVERVIEW, maxzoom: TILED_DEPTH_FULL,
    paint: {
      "raster-opacity": ["interpolate", ["linear"], ["zoom"], TILED_DEPTH_FROM, 1, TILED_DEPTH_FULL, 0],
      "raster-fade-duration": 0,
      "raster-resampling": "linear",
    },
  };
}
