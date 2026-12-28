import { VectorTile } from "@mapbox/vector-tile";
import { addProtocol } from "maplibre-gl";
import { PbfReader } from "pbf";
import { PMTiles } from "pmtiles";
import { RELIEF_MAXZOOM, RELIEF_URL, SEAFLOOR_BASE_URL, SEAFLOOR_BOUNDS, SEAFLOOR_COLOUR_MAXZOOM, SEAFLOOR_STORED_MAXZOOM, SEAFLOOR_STORED_MINZOOM, VECTOR_MAXZOOM, vectorTileTemplate } from "./mapTileSources";

/**
 * The Meeresboden ground and the depth lines (2026-12-26, "Ocean X-Ray &
 * Coastal Depth"), read from two PMTiles files the depth build puts on R2
 * (frontend/scripts/build_depth_tiles.py, docs/ocean-depth.md):
 *
 * - `seafloor://z/x/y`: heights as terrarium, sea from EMODnet (smoothed),
 *   land from Mapterhorn. The file holds zoom 2–7 everywhere in Europe and
 *   8–10 only along coasts and shelves; a tile it lacks is cut from the
 *   nearest coarser one and scaled up smoothly (bilinear, in metres, so no
 *   blocks), with Mapterhorn's own land laid over it. Outside Europe the sea
 *   is 0 m, which the style leaves to the ordinary water colour.
 *   Every tile is then cut to the map's own sea (2026-12-28, "das Grün geht
 *   über den Strand, dann blaue Flächen", Laboe): the coarse data's coast
 *   lay up to ~100 m off the drawn one, so the shallows ran up the beach in
 *   one place and left a strip of plain water in the next, and lakes behind
 *   the coast took the sea's colours. Now only the vector tiles' "ocean"
 *   carries a floor; land and lakes have none, and a strip of sea the data
 *   calls dry gets the shallowest band (`fitToSea`).
 * - `depthlines://z/x/y`: the depth lines as vector tiles up to zoom 9; the
 *   map scales them further itself.
 * - `seafloorfade://z/x/y?c=rrggbb`: the edge of the data, faded (2026-12-27,
 *   user's wish): the water colour `c` over the sea, rising to full in the
 *   last ~2° before the data ends, so the floor does not stop at a straight
 *   line. Land and the depths themselves stay as they are.
 *
 * Import once, before a map with these tiles is created.
 */

export const SEAFLOOR_TILES = "seafloor://{z}/{x}/{y}";
export const DEPTH_LINES_TILES = "depthlines://{z}/{x}/{y}";
export const DEPTH_LINES_LAYER = "depth";
export const SEAFLOOR_FADE_TILES = "seafloorfade://{z}/{x}/{y}";

const SIZE = 512;
const SEA = -0.5;
/** Sea the data calls dry, beside real depths: the shallowest band, full colour (lib/mapLook.ts TIEFSEE). */
export const SHALLOW = -1.5;

interface Archive { file: PMTiles; ready: Promise<boolean> }
let files: { seafloor: Archive; lines: Archive } | null = null;
/** An archive that cannot be read (not built yet, offline) is skipped, not asked again per tile. */
function open(name: string): Archive {
  const file = new PMTiles(`${SEAFLOOR_BASE_URL}/${name}`);
  return { file, ready: file.getHeader().then(() => true, () => false) };
}
function archive() {
  files ??= { seafloor: open("seafloor.pmtiles"), lines: open("lines.pmtiles") };
  return files;
}
async function tileOf(which: Archive, z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer | null> {
  if (!(await which.ready)) return null;
  try {
    return (await which.file.getZxy(z, x, y, signal))?.data ?? null;
  } catch {
    return null;
  }
}

/** Bounded promise cache: the terrain, the relief shading and the colour ask for the same tiles. */
class Kept<T> {
  private entries = new Map<string, Promise<T>>();
  constructor(private readonly size: number) {}
  get(key: string, make: () => Promise<T>): Promise<T> {
    let entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry;
    }
    entry = make();
    this.entries.set(key, entry);
    // A failure is not kept: the next request tries again.
    entry.catch(() => { if (this.entries.get(key) === entry) this.entries.delete(key); });
    while (this.entries.size > this.size) this.entries.delete(this.entries.keys().next().value!);
    return entry;
  }
}

/** Terrarium: height = r·256 + g + b/256 − 32768. */
export function decodeTerrarium(rgba: Uint8ClampedArray | Uint8Array): Float32Array {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768;
  return out;
}

export function encodeTerrarium(heights: Float32Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(heights.length * 4);
  for (let i = 0; i < heights.length; i++) {
    const v = Math.min(Math.max(heights[i] + 32768, 0), 65535.99);
    const r = Math.floor(v / 256), g = Math.floor(v % 256), b = Math.floor((v - Math.floor(v)) * 256);
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * The quarter (eighth, …) of a coarser tile that covers a finer one, scaled
 * to a full tile, bilinear on the heights. `levels` up, `fx`/`fy` the finer
 * tile's place inside the coarser one (0 … 2^levels − 1).
 */
export function cropUp(parent: Float32Array, size: number, levels: number, fx: number, fy: number): Float32Array {
  const scale = 2 ** levels;
  const out = new Float32Array(size * size);
  const step = 1 / scale;
  const max = size - 1;
  for (let j = 0; j < size; j++) {
    // Pixel centres: finer pixel j sits at (fy·size + j + 0.5) / scale − 0.5 in the parent.
    const py = Math.min(Math.max((fy * size + j + 0.5) * step - 0.5, 0), max);
    const y0 = Math.floor(py), y1 = Math.min(y0 + 1, max), wy = py - y0;
    for (let i = 0; i < size; i++) {
      const px = Math.min(Math.max((fx * size + i + 0.5) * step - 0.5, 0), max);
      const x0 = Math.floor(px), x1 = Math.min(x0 + 1, max), wx = px - x0;
      const top = parent[y0 * size + x0] * (1 - wx) + parent[y0 * size + x1] * wx;
      const bottom = parent[y1 * size + x0] * (1 - wx) + parent[y1 * size + x1] * wx;
      out[j * size + i] = top * (1 - wy) + bottom * wy;
    }
  }
  return out;
}

/**
 * Sea from the scaled coarser tile, land from the relief; nothing = 0 m.
 * Land below sea level (polders) stays at 0 m: only the build's water,
 * cut to the map's own water, carries depths.
 * With the map's sea known (`ocean`, 1 = sea) the depths hold there and
 * the relief everywhere else. Without it, where the depths are clearly sea
 * but the relief shows a low hump (the relief reads +1 to 2 m on wide strips
 * off sandy coasts such as the Landes, 2026-12-27), the depths win: else
 * those strips stood up as flat plateaus at the surface. A real cliff is
 * higher and stays.
 */
const CLEAR_SEA = -2;
const LOW_HUMP = 3;
export function mergeSeaLand(sea: Float32Array | null, land: Float32Array | null, length: number, ocean: Uint8Array | null = null): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const l = land ? land[i] : 0;
    const s = sea ? sea[i] : 0;
    const wet = ocean ? ocean[i] === 1 : l <= 0.5 || (s < CLEAR_SEA && l < LOW_HUMP);
    out[i] = s < SEA && wet ? s : Math.max(l, 0);
  }
  return out;
}

/**
 * Cuts heights to the map's sea (`ocean`, 1 = sea, as drawn): no floor on
 * land or in lakes, and the sea within `reach` pixels of real depths at
 * least the shallowest band, so the floor's colour meets the drawn coast
 * with no strip of plain water between. Far from any depth (outside the
 * data, gaps) the sea stays at 0 m: the style leaves it to the plain water.
 */
export function fitToSea(heights: Float32Array, ocean: Uint8Array, size: number, reach: number): Float32Array {
  const out = new Float32Array(heights.length);
  const wet = new Uint8Array(heights.length);
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    out[i] = ocean[i] ? h : h < SEA ? 0 : h;
    wet[i] = ocean[i] && h < SEA ? 1 : 0;
  }
  const near = dilate(wet, size, reach);
  for (let i = 0; i < out.length; i++) if (ocean[i] && near[i]) out[i] = Math.min(out[i], SHALLOW);
  return out;
}

/** 1 where a 1 lies within `reach` pixels (a square), row then column, by running counts. */
function dilate(mask: Uint8Array, size: number, reach: number): Uint8Array {
  const rows = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  const pass = (from: Uint8Array, to: Uint8Array, at: (line: number, k: number) => number) => {
    for (let line = 0; line < size; line++) {
      let count = 0;
      for (let k = 0; k < Math.min(reach, size); k++) count += from[at(line, k)];
      for (let k = 0; k < size; k++) {
        if (k + reach < size) count += from[at(line, k + reach)];
        if (k - reach - 1 >= 0) count -= from[at(line, k - reach - 1)];
        to[at(line, k)] = count > 0 ? 1 : 0;
      }
    }
  };
  pass(mask, rows, (line, k) => line * size + k);
  pass(rows, out, (line, k) => k * size + line);
  return out;
}

async function pixels(blob: Blob): Promise<Float32Array> {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    return decodeTerrarium(context.getImageData(0, 0, bitmap.width, bitmap.height).data);
  } finally {
    bitmap.close();
  }
}

const storedBytes = new Kept<ArrayBuffer | null>(96);
function stored(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  if (z < SEAFLOOR_STORED_MINZOOM || z > SEAFLOOR_STORED_MAXZOOM) return Promise.resolve(null);
  return storedBytes.get(`${z}/${x}/${y}`, () => tileOf(archive().seafloor, z, x, y));
}

const storedHeights = new Kept<Float32Array | null>(24);
function storedDecoded(z: number, x: number, y: number): Promise<Float32Array | null> {
  return storedHeights.get(`${z}/${x}/${y}`, async () => {
    const bytes = await stored(z, x, y);
    return bytes ? pixels(new Blob([bytes], { type: "image/webp" })) : null;
  });
}

const reliefHeights = new Kept<Float32Array | null>(24);
/** The land's heights; past the relief's deepest level its tile there, scaled up. */
function relief(z: number, x: number, y: number, signal?: AbortSignal): Promise<Float32Array | null> {
  if (z > RELIEF_MAXZOOM) {
    const up = z - RELIEF_MAXZOOM, px = x >> up, py = y >> up;
    return relief(RELIEF_MAXZOOM, px, py, signal).then((parent) => (parent ? cropUp(parent, SIZE, up, x - (px << up), y - (py << up)) : null));
  }
  return reliefHeights.get(`${z}/${x}/${y}`, async () => {
    const response = await fetch(RELIEF_URL.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)), { signal });
    // Mapterhorn answers 404 over open sea.
    if (!response.ok) return null;
    const heights = await pixels(await response.blob());
    return heights.length === SIZE * SIZE ? heights : null;
  });
}

/** The nearest coarser stored tile above (z, x, y), scaled to it; null = none. */
async function fromCoarser(z: number, x: number, y: number): Promise<Float32Array | null> {
  for (let up = 1; z - up >= SEAFLOOR_STORED_MINZOOM; up++) {
    const pz = z - up;
    if (pz > SEAFLOOR_STORED_MAXZOOM) continue;
    const px = x >> up, py = y >> up;
    const parent = await storedDecoded(pz, px, py);
    if (parent) return cropUp(parent, SIZE, up, x - (px << up), y - (py << up));
  }
  return null;
}

let flat: Promise<ImageBitmap> | null = null;
const toBitmap = (heights: Float32Array) =>
  createImageBitmap(new ImageData(encodeTerrarium(heights), SIZE, SIZE), { colorSpaceConversion: "none", premultiplyAlpha: "none" });

/**
 * The map's own sea on a tile: the vector tiles' "ocean" (lakes, rivers and
 * ponds are not sea), drawn into the tile, 1 = sea. null = unknown (no
 * index, offline): then nothing is cut.
 */
const oceans = new Kept<Uint8Array | null>(48);
function oceanOf(z: number, x: number, y: number): Promise<Uint8Array | null> {
  if (z > VECTOR_MAXZOOM) return Promise.resolve(null);
  return oceans.get(`${z}/${x}/${y}`, async () => {
    const template = await vectorTileTemplate();
    if (!template) return null;
    const response = await fetch(template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y))).catch(() => null);
    if (!response?.ok) return null;
    const water = new VectorTile(new PbfReader(new Uint8Array(await response.arrayBuffer()))).layers.water;
    const sea = new Uint8Array(SIZE * SIZE);
    if (!water) return sea;
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    const path = new Path2D();
    for (let i = 0; i < water.length; i++) {
      const feature = water.feature(i);
      // 3 = polygon. Holes run the other way round, so "nonzero" leaves them out.
      if (feature.type !== 3 || feature.properties.class !== "ocean") continue;
      for (const ring of feature.loadGeometry()) {
        ring.forEach((point, k) => (k ? path.lineTo(point.x, point.y) : path.moveTo(point.x, point.y)));
        path.closePath();
      }
    }
    const scale = SIZE / water.extent;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.fillStyle = "#fff";
    context.fill(path, "nonzero");
    const alpha = context.getImageData(0, 0, SIZE, SIZE).data;
    for (let i = 0; i < sea.length; i++) sea[i] = alpha[i * 4 + 3] >= 128 ? 1 : 0;
    return sea;
  }).catch(() => null);
}

/** How far off the drawn coast the coarse data's own coast may lie, in pixels of a zoom-`z` tile: ~3 pixels of the deepest stored level. */
const coastReach = (z: number) => 3 * 2 ** Math.max(0, z - SEAFLOOR_STORED_MAXZOOM);

const fittedHeights = new Kept<Float32Array>(32);
/**
 * A tile's heights as the map shows them: the stored tile, or one built from
 * the coarser one and the relief, then cut to the map's sea. A tile with no
 * depth at all needs no cut (and asks for no vector tile).
 */
function fitted(z: number, x: number, y: number): Promise<Float32Array> {
  return fittedHeights.get(`${z}/${x}/${y}`, async () => {
    const reach = coastReach(z);
    const own = await storedDecoded(z, x, y);
    if (own) {
      const ocean = own.some((h) => h < SEA) ? await oceanOf(z, x, y) : null;
      return ocean ? fitToSea(own, ocean, SIZE, reach) : own;
    }
    const [sea, land] = await Promise.all([fromCoarser(z, x, y), relief(z, x, y).catch(() => null)]);
    const ocean = sea?.some((h) => h < SEA) ? await oceanOf(z, x, y) : null;
    const merged = mergeSeaLand(sea, land, SIZE * SIZE, ocean);
    return ocean ? fitToSea(merged, ocean, SIZE, reach) : merged;
  });
}

/** The depth (positive metres) at a place, from the finest data there; null = land or no data. */
export async function seafloorDepthAt(longitude: number, latitude: number): Promise<number | null> {
  const z = SEAFLOOR_STORED_MAXZOOM;
  const n = 2 ** z;
  const fx = ((longitude + 180) / 360) * n;
  const rad = (latitude * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  const x = Math.floor(fx), y = Math.floor(fy);
  if (x < 0 || y < 0 || x >= n || y >= n) return null;
  const heights = (await storedDecoded(z, x, y)) ?? (await fromCoarser(z, x, y));
  if (!heights) return null;
  const i = Math.min(SIZE - 1, Math.floor((fx - x) * SIZE)), j = Math.min(SIZE - 1, Math.floor((fy - y) * SIZE));
  const h = heights[j * SIZE + i];
  return h < SEA ? -h : null;
}

const parse = (url: string) => {
  const match = url.match(/^[a-z]+:\/\/(\d+)\/(\d+)\/(\d+)/);
  if (!match) throw new Error(`bad tile url ${url}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])] as const;
};

addProtocol("seafloor", async (params) => {
  const [z, x, y] = parse(params.url);
  if (z > SEAFLOOR_COLOUR_MAXZOOM) throw new Error("beyond the seafloor zoom");
  const heights = await fitted(z, x, y);
  if (!heights.some((h) => h !== 0)) {
    flat ??= toBitmap(new Float32Array(SIZE * SIZE));
    // A fresh copy: MapLibre may close what it is handed.
    return { data: await createImageBitmap(await flat) };
  }
  return { data: await toBitmap(heights) };
});

const tileLon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const tileLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;
const tileX = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const tileY = (lat: number, z: number) => {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z);
};

/** EMODnet itself stops here: east of it the build has no depths. */
const EMODNET_EAST = 43;
/**
 * Where the depths really end: the build covers whole zoom-7 tiles around
 * SEAFLOOR_BOUNDS (so a little beyond them), EMODnet ends at 43° E.
 */
export function seafloorDataEdge(): [number, number, number, number] {
  const [w, s, e, n] = SEAFLOOR_BOUNDS;
  const z = 7;
  return [tileLon(tileX(w, z), z), tileLat(tileY(s, z) + 1, z), Math.min(EMODNET_EAST, tileLon(tileX(e, z) + 1, z)), tileLat(tileY(n, z), z)];
}

export const FADE_DEGREES = 2;
/** Just past the edge the drop from the floor to 0 m draws a cliff (relief shading, lines): covered too. */
const FADE_PAST = 0.25;
/** How much of the water colour covers the floor here: 0 inside, rising smoothly to 1 at the data's edge, 1 just past it, then 0. */
export function edgeFade(lon: number, lat: number, edge: readonly [number, number, number, number], width = FADE_DEGREES): number {
  const [w, s, e, n] = edge;
  const stretch = Math.cos((lat * Math.PI) / 180);
  const d = Math.min((lon - w) * stretch, (e - lon) * stretch, lat - s, n - lat);
  if (d < 0) return d > -FADE_PAST ? 1 : 0;
  if (d >= width) return 0;
  const t = 1 - d / width;
  return t * t * (3 - 2 * t);
}

let clear: Promise<ImageBitmap> | null = null;
const fades = new Kept<ImageBitmap | null>(32);
addProtocol("seafloorfade", async (params) => {
  const [z, x, y] = parse(params.url);
  const colour = /[?&]c=([0-9a-f]{6})/i.exec(params.url)?.[1] ?? "9dd0f5";
  const edge = seafloorDataEdge();
  const west = tileLon(x, z), east = tileLon(x + 1, z), north = tileLat(y, z), south = tileLat(y + 1, z);
  const [w, s, e, n] = edge;
  const inside = west > w + FADE_DEGREES * 2 && east < e - FADE_DEGREES * 2 && south > s + FADE_DEGREES && north < n - FADE_DEGREES;
  const outside = east < w - FADE_PAST * 2 || west > e + FADE_PAST * 2 || north < s - FADE_PAST || south > n + FADE_PAST;
  const bitmap = inside || outside ? null : await fades.get(`${z}/${x}/${y}/${colour}`, async () => {
    const heights = await fitted(z, x, y);
    const [r, g, b] = [0, 2, 4].map((at) => parseInt(colour.slice(at, at + 2), 16));
    const rgba = new Uint8ClampedArray(SIZE * SIZE * 4);
    let any = false;
    for (let j = 0; j < SIZE; j++) {
      const lat = tileLat(y + (j + 0.5) / SIZE, z);
      for (let i = 0; i < SIZE; i++) {
        const k = j * SIZE + i;
        const lon = west + ((i + 0.5) / SIZE) * (east - west);
        const beyond = lon < w || lon > e || lat < s || lat > n;
        // Inside only over the sea; just past the edge over all but land (the floor there is 0 m, the water plain).
        if (beyond ? heights[k] > 0.5 : !(heights[k] < SEA)) continue;
        const a = edgeFade(lon, lat, edge);
        if (a <= 0) continue;
        rgba.set([r, g, b, Math.round(a * 255)], k * 4);
        any = true;
      }
    }
    return any ? createImageBitmap(new ImageData(rgba, SIZE, SIZE)) : null;
  });
  if (bitmap) return { data: await createImageBitmap(bitmap) };
  clear ??= createImageBitmap(new ImageData(new Uint8ClampedArray(4), 1, 1));
  // A fresh copy: MapLibre may close what it is handed.
  return { data: await createImageBitmap(await clear) };
});

addProtocol("depthlines", async (params, abort) => {
  const [z, x, y] = parse(params.url);
  return { data: (await tileOf(archive().lines, z, x, y, abort.signal)) ?? new ArrayBuffer(0) };
});
