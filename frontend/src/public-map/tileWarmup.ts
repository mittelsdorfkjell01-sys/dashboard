import type { Map as MapLibreMap } from "maplibre-gl";
import { fetchableTileUrl } from "../lib/mapTileSources";

/**
 * Zooming out used to show empty ground while the coarser tiles loaded
 * (2026-12-02, "beim Rauszoomen nicht noch laden"). MapLibre has no prefetch
 * for zoom levels it has not shown yet, so once the map is idle this asks
 * the browser for the tiles of the coarser levels around the view, at low
 * priority. MapLibre's own request for them later is then an HTTP-cache (or
 * tile-sw) hit — the same URLs, the same CORS mode — and the ground is there
 * as soon as the zoom gets there.
 *
 * 2026-12-21 ("Höhen und Tiefen sollen beim Rauszoomen schon geladen sein"):
 * the warm-up reached three levels and stopped after 36 tiles, filled row by
 * row from the top, so relief and sea depth still came in only once the
 * zoom-out had ended. Now a source can be warmed all the way out to
 * `FLOOR_ZOOM`, each level from its centre out, nearest level first across
 * all sources, through a small queue of low-priority requests.
 */

/** Coarsest view zoom warmed unless the map names its own minimum. */
const FLOOR_ZOOM = 2;
/** Per idle pass and source, unless a source names its own budget. */
const MAX_TILES_PER_PASS = 36;
/** Requests in flight at once, so the warm-up never crowds out the map's own. */
const CONCURRENCY = 6;
/** "All the way out": more view levels than any map has. */
export const ALL_LEVELS = 24;

type TiledSource = { type?: string; tiles?: string[]; tileSize?: number; minzoom?: number; maxzoom?: number };

/** Web Mercator, the world as 0…1 across and down. */
const mercX = (lon: number) => (lon + 180) / 360;
const mercY = (lat: number) => {
  const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
};
/** A span of `half` around `mid`, pushed back inside 0…1 the way the map
 *  keeps the world on screen when zoomed far out. */
const window01 = (mid: number, half: number): [number, number] => {
  if (half >= 0.5) return [0, 1];
  const lo = Math.min(Math.max(mid - half, 0), 1 - 2 * half);
  return [lo, lo + 2 * half];
};

export type TileView = { west: number; south: number; east: number; north: number; zoom: number };
export type TileSourceInfo = {
  tileSize?: number; minzoom?: number; maxzoom?: number;
  /** Raster sources round the zoom where vector ones floor it. */
  raster?: boolean;
  /** The source's layers stop at this map zoom (e.g. the depth tint at 10):
   *  nearer levels need none of its tiles. */
  layerMaxzoom?: number;
  /** The source's layers start at this map zoom (e.g. the tiled depth at 5,
   *  under it the floor's overview carries the depth): coarser levels need
   *  none of its tiles. */
  layerMinzoom?: number;
  /** The map's own minimum zoom: no level beyond it is ever shown. */
  minViewZoom?: number;
};

/** Tile URLs of `levels` coarser view zooms around a view, nearest level
 *  first and each level from its centre out — a cut budget drops the rim. */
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
  const rounds = offset === 1 || source.raster === true;
  const floorView = Math.floor(source.minViewZoom ?? FLOOR_ZOOM);
  const base = Math.floor(view.zoom);
  // Which tile level each view zoom out shows, and the widest view showing
  // it: a source capped by its maxzoom keeps one level over many zooms.
  const plan = new Map<number, { step: number; widest: number }>();
  for (let step = fromStep; step <= levels; step += 1) {
    const viewZoom = base - step;
    if (fromStep > 0 && viewZoom < floorView) break;
    if (fromStep > 0 && source.layerMaxzoom !== undefined && viewZoom >= source.layerMaxzoom) continue;
    if (fromStep > 0 && source.layerMinzoom !== undefined && viewZoom + 1 <= source.layerMinzoom) break;
    const z = Math.min(source.maxzoom ?? 22, viewZoom + offset);
    if (z < (source.minzoom ?? 0)) break;
    const level = plan.get(z);
    if (level) level.widest = step;
    else plan.set(z, { step, widest: step });
  }
  const urls: LevelTile[] = [];
  // In Mercator units, where one level out is exactly twice the span (in
  // degrees of latitude it is not: the rim rows went missing).
  const west = mercX(view.west), east = mercX(view.east), north = mercY(view.north), south = mercY(view.south);
  const midX = (west + east) / 2, midY = (north + south) / 2;
  for (const [z, { step, widest }] of plan) {
    // The view at zoom `base - widest` shows this much more than the view
    // now; a rounding raster already shows the level half a zoom further out.
    const viewZoom = step === 0 ? view.zoom : base - widest - (rounds ? 0.5 : 0);
    const spread = 2 ** Math.max(0, view.zoom - viewZoom);
    const [left, right] = window01(midX, ((east - west) / 2) * spread);
    const [top, bottom] = window01(midY, ((south - north) / 2) * spread);
    const n = 2 ** z;
    const cell = (v: number) => Math.min(n - 1, Math.max(0, Math.floor(v * n)));
    const x0 = cell(left), x1 = cell(right), y0 = cell(top), y1 = cell(bottom);
    const cx = cell(midX), cy = cell(midY);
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

/** One source to warm: how many view zooms out (a number, or asked on each
 *  pass) and how many tiles per pass. */
export type WarmSource = { id: string; levels: number | (() => number); budget?: number };

/** The highest map zoom any shown layer of the source draws at, or null when
 *  none is shown (Karte or Luftbild hidden by the ground switch). */
/** The map zooms the source's visible layers cover, or null when none shows. */
function shownRange(map: MapLibreMap, id: string): [number, number] | null {
  let range: [number, number] | null = null;
  for (const layer of map.getStyle()?.layers ?? []) {
    if (!("source" in layer) || layer.source !== id || layer.layout?.visibility === "none") continue;
    range = [Math.min(range?.[0] ?? 24, layer.minzoom ?? 0), Math.max(range?.[1] ?? 0, layer.maxzoom ?? 24)];
  }
  return range;
}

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
      void fetch(fetchableTileUrl(url), { priority: "low" } as RequestInit)
        .catch(() => requested.delete(url))
        .finally(() => { running -= 1; pump(); });
    }
  };
  const onIdle = () => {
    if (!allowed() || map.getProjection()?.type === "globe") return;
    const bounds = map.getBounds();
    const view = { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth(), zoom: map.getZoom() };
    const levelsNow = sources.map((source) => (typeof source.levels === "function" ? source.levels() : source.levels));
    const ranges = sources.map(({ id }) => shownRange(map, id));
    const shown = ranges.map((range) => range?.[1] ?? null);
    // With the wind particles running the map goes idle after every frame;
    // the same camera, reach and layers need no second pass.
    const key = `${view.west.toFixed(3)},${view.north.toFixed(3)},${view.zoom.toFixed(2)},${levelsNow.join(",")},${shown.join(",")}`;
    if (key === lastView) return;
    lastView = key;
    // The new view's tiles go first: what is left of an older view is dropped.
    for (const url of queue.splice(0)) requested.delete(url);
    const next: LevelTile[] = [];
    sources.forEach(({ id, budget }, index) => {
      const source = map.getSource(id) as unknown as TiledSource | undefined;
      const template = source?.tiles?.[0];
      const upTo = shown[index];
      if (!template || !source || upTo === null) return;
      const info: TileSourceInfo = {
        ...source,
        raster: source.type === "raster" || source.type === "raster-dem",
        layerMaxzoom: upTo,
        layerMinzoom: ranges[index]?.[0] || undefined,
        minViewZoom: map.getMinZoom(),
      };
      for (const tile of levelTiles(template, view, info, 1, levelsNow[index], budget ?? MAX_TILES_PER_PASS)) {
        if (requested.has(tile.url)) continue;
        requested.add(tile.url);
        next.push(tile);
      }
    });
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
