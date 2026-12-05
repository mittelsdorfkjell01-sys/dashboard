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
/** Heights and sea depths (terrarium, keyless). */
export const DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
export const IMAGERY_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
