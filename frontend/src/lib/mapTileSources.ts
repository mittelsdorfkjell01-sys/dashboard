/**
 * Where the public maps' tiles come from — one place, so the map styles
 * (public-map/mapStyle.ts, components/locator/standardStyle.ts), the spot
 * page's prefetch (lib/mapPrefetch.ts) and the tile cache (public/tile-sw.js)
 * agree on the exact URLs: a prefetched or cached tile only helps when the
 * map later asks for the very same address.
 * No maplibre-gl import here, so pages can use it without loading the map.
 */

/** OpenFreeMap vector tiles: TileJSON whose `tiles` point at a dated build. */
export const VECTOR_TILEJSON_URL = "https://tiles.openfreemap.org/planet";
export const GLYPHS_URL = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
/** The vector tiles' deepest level. */
export const VECTOR_MAXZOOM = 14;

let vectorTemplate: Promise<string | null> | null = null;
/** The vector tiles' address template from the TileJSON (the dated build), asked once; null when it cannot be read. */
export function vectorTileTemplate(): Promise<string | null> {
  vectorTemplate ??= fetch(VECTOR_TILEJSON_URL)
    .then((response) => (response.ok ? response.json() : null))
    .then((json: { tiles?: string[] } | null) => json?.tiles?.[0] ?? null)
    .catch(() => { vectorTemplate = null; return null; });
  return vectorTemplate;
}

/**
 * Land relief (2026-12-20, "die Wassertiefen laden nach"): Mapterhorn —
 * Copernicus 30 m worldwide, national laser scans where there are some —
 * 512 px terrarium WebP from Cloudflare's edge, keyless. Measured from
 * Germany ~55 ms a tile, against 150–650 ms for the Mapzen tiles on Amazon
 * S3 (one US bucket, no CDN), which made the relief arrive after the map.
 * z12 exists everywhere; deeper only where laser scans are, so the sources
 * stop at 12 and let MapLibre scale up.
 * The sea is flat (0) in these tiles: no depths.
 */
export const RELIEF_URL = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp";
export const RELIEF_MAXZOOM = 12;

/**
 * Meeresboden and depth lines (2026-12-26): two PMTiles files built from
 * EMODnet Bathymetry (CC BY 4.0) and Mapterhorn by
 * frontend/scripts/build_depth_tiles.py, on R2 behind the same-origin
 * `/map-depth` rewrite (vercel.json). Europe only: `SEAFLOOR_BOUNDS` is the
 * build's area (keep both in step). A new build goes to a new version folder.
 */
export const SEAFLOOR_BASE_URL: string = import.meta.env.VITE_DEPTH_TILES_URL || "/map-depth/v2";
/** west, south, east, north */
export const SEAFLOOR_BOUNDS: readonly [number, number, number, number] = [-32, 27, 43, 72];
export const SEAFLOOR_STORED_MINZOOM = 2;
export const SEAFLOOR_STORED_MAXZOOM = 10;
/** Beyond the stored zooms the land still gains Mapterhorn's detail. The
 *  tilted terrain stops here. */
export const SEAFLOOR_MAXZOOM = 12;
/** The seafloor's colours and shading are cut to the map's own coast
 *  (seafloorProtocol.ts), from the vector tiles' deepest level: so deep they
 *  go too, or the cut is blurred again by scaling up (2026-12-28). */
export const SEAFLOOR_COLOUR_MAXZOOM = 14;
export const DEPTH_LINES_MAXZOOM = 9;

/** Whether the depth layers have data at a place. */
export function hasSeafloor(longitude: number, latitude: number): boolean {
  const [w, s, e, n] = SEAFLOOR_BOUNDS;
  return longitude >= w && longitude <= e && latitude >= s && latitude <= n;
}

/**
 * Esri World Imagery, asked with `blankTile=false`: where Esri has no image
 * at a zoom it answers 404 instead of its grey "Map data not yet available"
 * tile (2026-12-20, "manche Stellen abgeschnitten" — e.g. Cabarete z19,
 * Dakhla z18). The maps load it through `imagery://` (lib/imageryProtocol),
 * which then fills the gap from the next coarser real image.
 */
export const IMAGERY_HTTP_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false";
export const IMAGERY_PROTOCOL = "imagery";
export const IMAGERY_URL = `${IMAGERY_PROTOCOL}://{z}/{y}/{x}`;

/** The address the browser itself fetches for a tile template (prefetch and
 *  warm-up cannot call a MapLibre protocol). */
export function fetchableTileUrl(url: string): string {
  const match = url.match(new RegExp(`^${IMAGERY_PROTOCOL}://([^/]+)/([^/]+)/([^/?]+)$`));
  if (!match) return url;
  return IMAGERY_HTTP_URL.replace("{z}", match[1]).replace("{y}", match[2]).replace("{x}", match[3]);
}
