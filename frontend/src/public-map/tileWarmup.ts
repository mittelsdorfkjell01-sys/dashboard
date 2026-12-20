import type { Map as MapLibreMap } from "maplibre-gl";
import { fetchableTileUrl } from "../lib/mapTileSources";

/**
 * Zooming out used to show empty ground while the coarser tiles loaded
 * (2026-12-02, "beim Rauszoomen nicht noch laden"). MapLibre has no prefetch
 * for zoom levels it has not shown yet, so once the map is idle this asks
 * the browser for the tiles of the next three coarser levels around the
 * view, at low priority. MapLibre's own request for them later is then an
 * HTTP-cache hit — the same URLs, the same CORS mode — and the ground is
 * there as soon as the zoom gets there.
 */

const LEVELS_OUT = 3;
/** Per idle pass and source; three levels around a phone view need ~10–20. */
const MAX_TILES_PER_PASS = 36;

type TiledSource = { tiles?: string[]; tileSize?: number; minzoom?: number; maxzoom?: number };

const lon2x = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat: number, z: number) => {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z);
};

export type TileView = { west: number; south: number; east: number; north: number; zoom: number };
type TileSourceInfo = { tileSize?: number; minzoom?: number; maxzoom?: number };

/** Tile URLs of `levels` coarser zooms around a view, nearest level first. */
export function coarserTileUrls(template: string, view: TileView, source: TileSourceInfo, levels = LEVELS_OUT, limit = MAX_TILES_PER_PASS): string[] {
  return levelTileUrls(template, view, source, 1, levels, limit);
}

/** Tile URLs the view itself shows, at its own zoom. */
export function viewTileUrls(template: string, view: TileView, source: TileSourceInfo, limit = MAX_TILES_PER_PASS): string[] {
  return levelTileUrls(template, view, source, 0, 0, limit);
}

/** The view a `width`×`height` CSS-px map shows around a point at a canvas
 *  (512 px) zoom — for warming a map before it is open. */
export function viewAround(lng: number, lat: number, zoom: number, width: number, height: number): TileView {
  const world = 512 * 2 ** zoom;
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  const x = ((lng + 180) / 360) * world;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * world;
  const toLng = (px: number) => (px / world) * 360 - 180;
  const toLat = (py: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / world))) * 180) / Math.PI;
  return { west: toLng(x - width / 2), east: toLng(x + width / 2), north: toLat(y - height / 2), south: toLat(y + height / 2), zoom };
}

function levelTileUrls(template: string, view: TileView, source: TileSourceInfo, fromStep: number, levels: number, limit: number): string[] {
  // A 256 px raster tile sits one level deeper than the 512 px map world.
  const offset = (source.tileSize ?? 512) === 256 ? 1 : 0;
  const current = Math.min(source.maxzoom ?? 22, Math.floor(view.zoom) + offset);
  const urls: string[] = [];
  const midLon = (view.west + view.east) / 2, midLat = (view.south + view.north) / 2;
  for (let step = fromStep; step <= levels; step += 1) {
    const z = current - step;
    if (z < (source.minzoom ?? 0)) break;
    // One level out shows twice the span: cover that, centred on the view.
    const halfLon = ((view.east - view.west) / 2) * 2 ** step;
    const halfLat = ((view.north - view.south) / 2) * 2 ** step;
    const n = 2 ** z;
    const x0 = Math.max(0, lon2x(Math.max(-180, midLon - halfLon), z));
    const x1 = Math.min(n - 1, lon2x(Math.min(179.9999, midLon + halfLon), z));
    const y0 = Math.max(0, lat2y(midLat + halfLat, z));
    const y1 = Math.min(n - 1, lat2y(midLat - halfLat, z));
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      if (urls.length >= limit) return urls;
      urls.push(template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
    }
  }
  return urls;
}

/** Starts warming on every idle; returns the cleanup. */
export function warmCoarserTiles(map: MapLibreMap, sourceIds: string[], allowed: () => boolean): () => void {
  const requested = new Set<string>();
  const onIdle = () => {
    if (!allowed() || map.getProjection()?.type === "globe") return;
    const bounds = map.getBounds();
    const view = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth(), zoom: map.getZoom() };
    for (const id of sourceIds) {
      const source = map.getSource(id) as unknown as TiledSource | undefined;
      const template = source?.tiles?.[0];
      if (!template) continue;
      for (const url of coarserTileUrls(template, view, source)) {
        if (requested.has(url)) continue;
        requested.add(url);
        // A miss is harmless: MapLibre requests the tile itself when needed.
        void fetch(fetchableTileUrl(url), { priority: "low" } as RequestInit).catch(() => requested.delete(url));
      }
    }
    if (requested.size > 2000) requested.clear();
  };
  map.on("idle", onIdle);
  return () => { map.off("idle", onIdle); };
}
