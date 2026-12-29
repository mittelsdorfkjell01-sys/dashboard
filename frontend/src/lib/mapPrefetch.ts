import { viewAround, viewTileUrls } from "../public-map/tileWarmup";
import { vectorTileTemplate } from "./mapTileSources";

/**
 * Warming the maps a spot page leads to (2026-12-03, "wenn man einen Spot
 * öffnet, soll die Karte nicht noch laden"). While the spot page is open and
 * idle, the browser fetches — at low priority — the tiles the two maps show
 * when they open: the Lage map on Spot-Info and /map from the Daten tab.
 * With the tile cache (public/tile-sw.js) they then stay for later visits.
 * Only what opening needs (~25 tiles); zooming out on /map is warmed there.
 * The landing warms /map's code (`prefetchPublicMap`).
 * Never on Save-Data, 2G or 3G.
 */

/** Save-Data and slow connections (2G, and 3G since 2026-12-29, option 15)
 *  get nothing fetched ahead: no tiles, no next hour, no code. */
export function allowsPrefetch(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !connection?.saveData && !["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "");
}

/** The Lage map opens at canvas zoom 14 (components/LocatorMap INITIAL_ZOOM
 *  = POI_LOAD_ZOOM). */
const LOCATOR_ZOOM = 14;
/** /map from the Daten tab: shared SPOT_FOCUS_ZOOM 11 = canvas 10. */
const WEATHER_MAP_ZOOM = 10;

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
  // the ones asked for). Both maps open on Satellit (the Lage map since
  // 2026-12-12, /map since 2026-12-28): they ask for the vector names but no
  // heights; the imagery is Esri's and is never fetched ahead.
  if (!vector) return [];
  const urls = [
    ...viewTileUrls(vector, locator, { tileSize: 512, maxzoom: 14 }),
    ...viewTileUrls(vector, weather, { tileSize: 512, maxzoom: 14 }),
  ];
  return [...new Set(urls)];
}

/** Fetches the opening tiles of both maps around a spot, a few at a time. */
export async function prefetchSpotMaps(lng: number, lat: number): Promise<void> {
  if (!allowsPrefetch()) return;
  await fetchAhead(spotMapTileUrls(await vectorTileTemplate(), lng, lat, { width: window.innerWidth, height: window.innerHeight }));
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

let publicMapWarmed = false;

/**
 * Warms /map while the landing idles: its code and MapLibre's worker. Its
 * opening picture is Satellit since 2026-12-28, Esri's imagery, which is
 * never fetched ahead (before: the Gelände map's floor, depth and relief,
 * 2026-12-24).
 */
export async function prefetchPublicMap(): Promise<void> {
  if (publicMapWarmed || !allowsPrefetch()) return;
  publicMapWarmed = true;
  // The same specifier as the /map route (main.tsx), so it is the same chunk.
  await import("../public-map/PublicMap").catch(() => undefined);
  // MapLibre's worker script is only asked for when the map is created, and
  // the map draws nothing before it runs (~0.5 MB; lib/maplibreWorker.ts).
  const worker = await import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url").catch(() => null);
  if (worker) await fetchAhead([worker.default]);
}
