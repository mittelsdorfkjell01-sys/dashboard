import { addProtocol, type AddProtocolAction } from "maplibre-gl";
import { imageryTileExists } from "./imageryCoverage";
import { IMAGERY_HTTP_URL, IMAGERY_PROTOCOL } from "./mapTileSources";

/**
 * Esri imagery without grey holes (2026-12-20). Esri's mosaic does not reach
 * every zoom everywhere; asked with `blankTile=false` a missing tile is a 404
 * (without CORS headers, so fetch just fails). Then this cuts the matching
 * quarter (eighth, …) out of the next coarser tile that exists and scales it
 * up: a little softer there, but a real picture instead of "Map data not yet
 * available". Only in memory — nothing is stored (Esri's terms).
 *
 * 2026-12-26 ("eine Hälfte dunkler und verpixelt"): which tiles exist comes
 * from Esri's tilemap (lib/imageryCoverage). A tile that exists but fails to
 * load is retried and, failing that, left to MapLibre's error path — before,
 * a dropped connection looked like a gap and got a blurred stand-in that the
 * map kept until reload. Gaps are filled from at most two levels up (a 4×
 * blow-up); deeper gaps are avoided by capping the zoom (lib/imageryZoom).
 * Import once, before a map with `imagery://` tiles is created.
 */

const TILE = 256;
/** At most this many levels up (z19 → z17); beyond, the gap stays a gap. */
const MAX_LEVELS_UP = 2;
/** Waits before the 2nd and 3rd try of a tile that exists. */
const RETRY_DELAYS_MS = [300, 900];

const tileHttpUrl = (z: number, x: number, y: number) =>
  IMAGERY_HTTP_URL.replace("{z}", String(z)).replace("{y}", String(y)).replace("{x}", String(x));

/** Coarser tiles are shared by up to 4^d finer ones: one fetch each. */
const coarser = new Map<string, Promise<ImageBitmap | null>>();
const COARSER_KEEP = 48;

async function fetchOnce(url: string, signal?: AbortSignal): Promise<Blob | null> {
  try {
    const response = await fetch(url, { signal });
    return response.ok ? await response.blob() : null;
  } catch (error) {
    if (signal?.aborted) throw error;
    // A 404 without CORS headers lands here, as does a dropped connection.
    return null;
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); reject(signal?.reason); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** `retry`: the tile is known to exist, so a failure is the network's. */
async function fetchTile(url: string, signal?: AbortSignal, retry = false, tried = 0): Promise<Blob | null> {
  const delays = retry ? RETRY_DELAYS_MS : [];
  for (let attempt = tried; ; attempt += 1) {
    if (attempt > 0) {
      if (attempt > delays.length) return null;
      await wait(delays[attempt - 1], signal);
    }
    const blob = await fetchOnce(url, signal);
    if (blob) return blob;
  }
}

function coarserBitmap(z: number, x: number, y: number): Promise<ImageBitmap | null> {
  const key = `${z}/${x}/${y}`;
  let entry = coarser.get(key);
  if (!entry) {
    entry = fetchTile(tileHttpUrl(z, x, y)).then((blob) => (blob ? createImageBitmap(blob) : null)).catch(() => null);
    coarser.set(key, entry);
    // A failure is not kept: a later tile of the area tries again.
    const kept = entry;
    void kept.then((bitmap) => { if (!bitmap && coarser.get(key) === kept) coarser.delete(key); });
    if (coarser.size > COARSER_KEEP) {
      const oldest = coarser.keys().next().value!;
      void coarser.get(oldest)?.then((bitmap) => bitmap?.close());
      coarser.delete(oldest);
    }
  }
  return entry;
}

/** The part of a coarser tile that covers tile (z, x, y), scaled to 256 px. */
async function fromCoarser(z: number, x: number, y: number): Promise<ImageBitmap | null> {
  for (let up = 1; up <= MAX_LEVELS_UP && z - up >= 0; up += 1) {
    if (await imageryTileExists(z - up, x >> up, y >> up) === false) continue;
    const parent = await coarserBitmap(z - up, x >> up, y >> up);
    if (!parent) continue;
    const size = TILE / 2 ** up;
    const sx = (x - ((x >> up) << up)) * size;
    const sy = (y - ((y >> up) << up)) * size;
    const canvas = document.createElement("canvas");
    canvas.width = TILE;
    canvas.height = TILE;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(parent, sx, sy, size, size, 0, 0, TILE, TILE);
    return createImageBitmap(canvas);
  }
  return null;
}

const loadImageryTile: AddProtocolAction = async (params, abortController) => {
  const match = params.url.match(/^[a-z]+:\/\/(\d+)\/(\d+)\/(\d+)/);
  if (!match) throw new Error(`Bad imagery tile address: ${params.url}`);
  const [z, y, x] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const url = tileHttpUrl(z, x, y);
  const signal = abortController.signal;
  // Asked alongside the tile, so a tile that is there costs no extra wait.
  const known = imageryTileExists(z, x, y);
  const blob = await fetchOnce(url, signal);
  if (blob) return { data: await blob.arrayBuffer() };
  if (await known === true) {
    // A picture Esri has but the network did not bring: try again, and else
    // no blurred stand-in, which MapLibre would keep until reload — the
    // error lets the map offer one.
    const again = await fetchTile(url, signal, true, 1);
    if (again) return { data: await again.arrayBuffer() };
    throw new Error(`Imagery tile ${z}/${x}/${y} failed to load`);
  }
  const filled = await fromCoarser(z, x, y);
  if (filled) return { data: filled };
  throw new Error(`No imagery for ${z}/${x}/${y}`);
};

let registered = false;
export function registerImageryProtocol(): void {
  if (registered) return;
  registered = true;
  // MapLibre accepts an ImageBitmap from a protocol for raster tiles.
  addProtocol(IMAGERY_PROTOCOL, loadImageryTile);
}

registerImageryProtocol();

/** Exported for tests. */
export const __test = { fromCoarser, loadImageryTile, coarser };
