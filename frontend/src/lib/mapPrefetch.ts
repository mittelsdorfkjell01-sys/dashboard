import { viewAround, viewTileUrls, type TileView } from "../public-map/tileWarmup";
import { parseFieldUrlState } from "../weather-map/fieldUrlState";
import { FLOOR_DEPTH_MAXZOOM, FLOOR_OVERVIEW_MAXZOOM, FLOOR_SEA_URL, floorDepthUrl, floorOverviewUrl } from "./mapFloor";
import { RELIEF_URL, VECTOR_TILEJSON_URL } from "./mapTileSources";
import type { MapTheme } from "./mapTheme";

/**
 * Warming the maps a spot page leads to (2026-12-03, "wenn man einen Spot
 * öffnet, soll die Karte nicht noch laden"). While the spot page is open and
 * idle, the browser fetches — at low priority — the tiles the two maps show
 * when they open: the Lage map on Spot-Info and /map from the Daten tab.
 * With the tile cache (public/tile-sw.js) they then stay for later visits.
 * Only what opening needs (~25 tiles); zooming out on /map is warmed there.
 * The landing warms /map's opening view the same way (`prefetchPublicMap`).
 * Never on Save-Data or 2G.
 */

/** Save-Data and slow connections get nothing fetched ahead. */
export function allowsPrefetch(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !connection?.saveData && !["slow-2g", "2g"].includes(connection?.effectiveType ?? "");
}

/** The Lage map opens at canvas zoom 14 (components/LocatorMap INITIAL_ZOOM
 *  = POI_LOAD_ZOOM). */
const LOCATOR_ZOOM = 14;
/** /map from the Daten tab: shared SPOT_FOCUS_ZOOM 11 = canvas 10. */
const WEATHER_MAP_ZOOM = 10;

let vectorTemplate: Promise<string | null> | null = null;
function vectorTiles(): Promise<string | null> {
  vectorTemplate ??= fetch(VECTOR_TILEJSON_URL)
    .then((response) => (response.ok ? response.json() : null))
    .then((json: { tiles?: string[] } | null) => json?.tiles?.[0] ?? null)
    .catch(() => { vectorTemplate = null; return null; });
  return vectorTemplate;
}

const requested = new Set<string>();

/** The tile URLs both maps need to open around a spot (exported for tests). */
export function spotMapTileUrls(vector: string | null, lng: number, lat: number, viewport: { width: number; height: number }): string[] {
  // As LocatorMap: clamp(20rem, 55svh, 27.5rem) high and full width on
  // phones; from lg on it fills two of three columns, about 480 px high.
  const desktop = viewport.width >= 1024;
  const locatorWidth = desktop ? Math.min(viewport.width * 0.66, 900) : viewport.width;
  const locatorHeight = desktop ? 480 : Math.min(440, Math.max(320, viewport.height * 0.55));
  const locator = viewAround(lng, lat, LOCATOR_ZOOM, locatorWidth, locatorHeight);
  const weather = viewAround(lng, lat, WEATHER_MAP_ZOOM, viewport.width, viewport.height);
  // Same source limits as the styles (else the warmed addresses would not be
  // the ones asked for). The Lage map opens on Luftbild since 2026-12-12: it
  // asks for the vector names but no heights; its imagery is Esri's and is
  // never fetched ahead. /map's relief (Mapterhorn, 512 px) reaches z11;
  // its depth tint is already faded out at the zoom it opens on.
  const urls = [
    ...(vector ? viewTileUrls(vector, locator, { tileSize: 512, maxzoom: 14 }) : []),
    ...(vector ? viewTileUrls(vector, weather, { tileSize: 512, maxzoom: 14 }) : []),
    ...viewTileUrls(RELIEF_URL, weather, { tileSize: 512, maxzoom: 11 }),
  ];
  return [...new Set(urls)];
}

/** Fetches the opening tiles of both maps around a spot, a few at a time. */
export async function prefetchSpotMaps(lng: number, lat: number): Promise<void> {
  if (!allowsPrefetch()) return;
  await fetchAhead(spotMapTileUrls(await vectorTiles(), lng, lat, { width: window.innerWidth, height: window.innerHeight }));
}

/** Fetches `urls` not asked for yet, four at a time, at low priority. */
async function fetchAhead(urls: string[]): Promise<void> {
  const queue = urls.filter((url) => !requested.has(url));
  for (const url of queue) requested.add(url);
  const worker = async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      // A miss is harmless: the map asks for the tile itself when needed.
      await fetch(url, { priority: "low" } as RequestInit).catch(() => requested.delete(url!));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/** MapLibre rounds the zoom for raster tiles where vector ones floor it: the
 *  same view at the zoom the raster level is chosen by. */
const rasterLevelView = (view: TileView): TileView => ({ ...view, zoom: Math.round(view.zoom) });

/**
 * What /map, opened bare from the landing's Karte pill, needs to show its
 * whole picture at once (2026-12-24, "die Karte soll so fertig geladen sein
 * wie ganz rausgezoomt, sodass man Höhen und Tiefen gut sieht"): the floor's
 * sea, the depth of the overview and the relief of the opening view. Not the
 * vector tiles: at that zoom they weigh ~9 MB, too much to fetch for every
 * landing visit; they add names, borders and lakes once the map is open.
 * Exported for tests.
 */
export function publicMapStartUrls(theme: MapTheme, viewport: { width: number; height: number }): string[] {
  // /map without a camera in its address: fieldUrlState's default, in the
  // map's canvas zoom (shared zoom − 1, as public-map/PublicMap).
  const { center, zoom } = parseFieldUrlState("");
  const view = rasterLevelView(viewAround(center[0], center[1], zoom - 1, viewport.width, viewport.height));
  return [
    FLOOR_SEA_URL,
    ...viewTileUrls(floorOverviewUrl(theme), view, { tileSize: 256, maxzoom: FLOOR_OVERVIEW_MAXZOOM }, 64),
    ...viewTileUrls(floorDepthUrl(theme), view, { tileSize: 256, maxzoom: FLOOR_DEPTH_MAXZOOM }, 64),
    ...viewTileUrls(RELIEF_URL, view, { tileSize: 512, maxzoom: 11 }, 64),
  ];
}

let publicMapWarmed = false;

/** Warms /map while the landing idles: its code, then its opening picture. */
export async function prefetchPublicMap(theme: MapTheme): Promise<void> {
  if (publicMapWarmed || !allowsPrefetch()) return;
  publicMapWarmed = true;
  // The same specifier as the /map route (main.tsx), so it is the same chunk.
  await import("../public-map/PublicMap").catch(() => undefined);
  // MapLibre's worker script is only asked for when the map is created, and
  // the map draws nothing before it runs (~0.5 MB; lib/maplibreWorker.ts).
  const worker = await import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url").catch(() => null);
  if (worker) await fetchAhead([worker.default]);
  await fetchAhead(publicMapStartUrls(theme, { width: window.innerWidth, height: window.innerHeight }));
}
