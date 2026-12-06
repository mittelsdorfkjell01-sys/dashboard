/**
 * The floor of the public map (2026-12-06, "das Nachladen soll komplett
 * entfernt werden"): the sea and its depth tint, two small files loaded with
 * the style and then always there. Zooming out no longer waits for tiles to
 * show where the sea is; the tiles add the exact coast, lakes, names.
 *
 * Built by scripts/build_map_floor.py — the sea is the OSM coastline SHRUNK
 * by 2 km towards open water, so its edge never lies on land; the depth is
 * cut by the same shape. A new build gets a new `-vN` name here and there.
 */

export const FLOOR_SEA_URL = "/map-floor/sea-v1.json";
export const FLOOR_DEPTH_URL = "/map-floor/depth-v1.webp";

/** The image's corners — tile edges of level 5, printed by the script. */
const WEST = -33.75, EAST = 56.25, NORTH = 74.01954331150226, SOUTH = 21.943045533438177;
export const FLOOR_DEPTH_CORNERS: [[number, number], [number, number], [number, number], [number, number]] = [
  [WEST, NORTH], [EAST, NORTH], [EAST, SOUTH], [WEST, SOUTH],
];
