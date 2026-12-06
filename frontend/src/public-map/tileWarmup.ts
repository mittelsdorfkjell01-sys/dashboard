import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Zooming out used to show empty ground while the coarser tiles loaded
 * (2026-12-02, "beim Rauszoomen nicht noch laden"). MapLibre has no prefetch
 * for zoom levels it has not shown yet, so once the map is idle this asks
 * the browser for the tiles of the coarser levels around the view, at low
 * priority. MapLibre's own request for them later is then an HTTP-cache (or
 * tile-sw) hit — the same URLs, the same CORS mode — and the ground is there
 * as soon as the zoom gets there.
 *
 * 2026-12-06 ("die Karte soll schon komplett vorgeladen sein"): the warm-up
 * reached only three levels and stopped after 36 tiles in total, filled row
 * by row from the top — on a desktop not even the first coarser level of the
 * height tiles was complete, and zooming from a spot out to Europe ran into
 * empty sand and blocky depth. Now the ground and the depth go all the way
 * down to `FLOOR_ZOOM`, each level centre-out, through a small queue.
 */

/** Coarsest level worth warming: below it the whole earth is a few tiles. */
const FLOOR_ZOOM = 2;
/** Per idle pass and source; three levels around a phone view need ~10–20. */
const MAX_TILES_PER_PASS = 36;
/** Requests in flight at once, so the warm-up never crowds out the map's own. */
const CONCURRENCY = 8;

type TiledSource = { type?: string; tiles?: string[]; tileSize?: number; minzoom?: number; maxzoom?: number };

const lon2x = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat: number, z: number) => {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z);
};

export type TileView = { west: number; south: number; east: number; north: number; zoom: number };
type TileSourceInfo = { tileSize?: number; minzoom?: number; maxzoom?: number; raster?: boolean; heights?: boolean };

/** Tile URLs of `levels` coarser zooms around a view, nearest level first and
 *  each level from its centre out — a cut budget drops the rim, not a half. */
export function coarserTileUrls(template: string, view: TileView, source: TileSourceInfo, levels = 3, limit = MAX_TILES_PER_PASS): string[] {
  return levelTiles(template, view, source, 1, levels, limit).map((tile) => tile.url);
}

/** Tile URLs the view itself shows, at its own zoom. */
export function viewTileUrls(template: string, view: TileView, source: TileSourceInfo, limit = MAX_TILES_PER_PASS): string[] {
  return levelTiles(template, view, source, 0, 0, limit).map((tile) => tile.url);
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

type LevelTile = { url: string; step: number };

function levelTiles(template: string, view: TileView, source: TileSourceInfo, fromStep: number, levels: number, limit: number): LevelTile[] {
  // A 256 px raster tile sits one level deeper than the 512 px map world.
  const offset = (source.tileSize ?? 512) === 256 ? 1 : 0;
  const current = Math.min(source.maxzoom ?? 22, Math.floor(view.zoom) + offset);
  const floor = Math.max(source.minzoom ?? 0, fromStep > 0 ? FLOOR_ZOOM : 0);
  const urls: LevelTile[] = [];
  const midLon = (view.west + view.east) / 2, midLat = (view.south + view.north) / 2;
  for (let step = fromStep; step <= levels; step += 1) {
    const z = current - step;
    if (z < floor) break;
    // One level out shows twice the span: cover that, centred on the view.
    // Counted from the view's own level, not `current`: a source capped by
    // its maxzoom sits several levels below the view already.
    // Raster sources round the zoom where vector ones floor it, so at x.5+
    // they already show the next coarser level over a wider span: half a
    // level more for them.
    const rounds = offset === 1 || source.raster === true;
    const spread = 2 ** (Math.max(0, Math.floor(view.zoom) + offset - z) + (rounds ? 0.5 : 0));
    const halfLon = ((view.east - view.west) / 2) * spread;
    const halfLat = ((view.north - view.south) / 2) * spread;
    const n = 2 ** z;
    // Relief shading also loads each tile's neighbours, for its edges —
    // warmed for the next two levels only: further out they would triple
    // the height tiles for a strip at the screen's rim.
    const ring = source.heights && step <= fromStep + 1 ? 1 : 0;
    const x0 = Math.max(0, lon2x(Math.max(-180, midLon - halfLon), z) - ring);
    const x1 = Math.min(n - 1, lon2x(Math.min(179.9999, midLon + halfLon), z) + ring);
    const y0 = Math.max(0, lat2y(midLat + halfLat, z) - ring);
    const y1 = Math.min(n - 1, lat2y(midLat - halfLat, z) + ring);
    const cx = lon2x(midLon, z), cy = lat2y(midLat, z);
    const tiles: [number, number][] = [];
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) tiles.push([x, y]);
    tiles.sort((a, b) => Math.max(Math.abs(a[0] - cx), Math.abs(a[1] - cy)) - Math.max(Math.abs(b[0] - cx), Math.abs(b[1] - cy)));
    for (const [x, y] of tiles) {
      if (urls.length >= limit) return urls;
      urls.push({ url: template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)), step });
    }
  }
  return urls;
}

/** One source to warm: how many coarser levels and how many tiles per pass. */
export type WarmSource = { id: string; levels: number; budget?: number };

/** Starts warming on every idle; returns the cleanup. */
export function warmCoarserTiles(map: MapLibreMap, sources: WarmSource[], allowed: () => boolean): () => void {
  const requested = new Set<string>();
  const queue: string[] = [];
  let running = 0;
  let stopped = false;
  let lastView = "";
  const pump = () => {
    while (!stopped && running < CONCURRENCY && queue.length) {
      const url = queue.shift()!;
      running += 1;
      // A miss is harmless: MapLibre requests the tile itself when needed.
      void fetch(url, { priority: "low" } as RequestInit)
        .catch(() => requested.delete(url))
        .finally(() => { running -= 1; pump(); });
    }
  };
  const onIdle = () => {
    if (!allowed() || map.getProjection()?.type === "globe") return;
    const bounds = map.getBounds();
    const view = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth(), zoom: map.getZoom() };
    // With the wind particles running the map goes idle after every frame;
    // the same camera needs no second pass.
    const key = `${view.west.toFixed(3)},${view.north.toFixed(3)},${view.zoom.toFixed(2)}`;
    if (key === lastView) return;
    lastView = key;
    // The new view's tiles go first: what is left of an older view is dropped.
    for (const url of queue.splice(0)) requested.delete(url);
    const next: LevelTile[] = [];
    for (const { id, levels, budget } of sources) {
      const source = map.getSource(id) as unknown as TiledSource | undefined;
      const template = source?.tiles?.[0];
      if (!template) continue;
      const info = { ...source, raster: source.type === "raster" || source.type === "raster-dem", heights: source.type === "raster-dem" };
      for (const tile of levelTiles(template, view, info, 1, levels, budget ?? MAX_TILES_PER_PASS)) {
        if (requested.has(tile.url)) continue;
        requested.add(tile.url);
        next.push(tile);
      }
    }
    // Across the sources the nearest level first: the ground of the next
    // zoom step is complete before any source reaches for the whole earth.
    // (`sort` is stable, so each level keeps its centre-out order.)
    queue.push(...next.sort((a, b) => a.step - b.step).map((tile) => tile.url));
    if (requested.size > 4000) requested.clear();
    pump();
  };
  map.on("idle", onIdle);
  return () => { stopped = true; queue.length = 0; map.off("idle", onIdle); };
}
