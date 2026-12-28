import { fetchTile } from "./tileFetch";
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
 *   Rivers, estuaries and lagoons that meet the sea take its colour on for
 *   ~250 m and let it fade out (2026-12-28, "zu Flüssen ein sehr harter
 *   Übergang"): their floor rises from the shallowest band to the dry edge,
 *   which the colour ramp draws as turquoise fading into the plain water
 *   (`fadeIntoRivers`, across tile edges).
 * - `seafloorterrain://z/x/y`: the same heights shaped for the tilted Karte's
 *   terrain alone (`shapeTerrain`, 2026-12-28): land flatter than the sea,
 *   lightly rounded, the shore ramped. Colours and shading keep the real ones.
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
/** The tilted Karte's ground: the seafloor's heights shaped for the eye (`shapeTerrain`); colours and shading keep SEAFLOOR_TILES. */
export const SEAFLOOR_TERRAIN_TILES = "seafloorterrain://{z}/{x}/{y}";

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
    const sea = ocean[i] === SEA_WATER;
    out[i] = sea ? h : h < SEA ? 0 : h;
    wet[i] = sea && h < SEA ? 1 : 0;
  }
  const near = dilate(wet, size, reach);
  for (let i = 0; i < out.length; i++) if (ocean[i] === SEA_WATER && near[i]) out[i] = Math.min(out[i], SHALLOW);
  return out;
}

/** The water mask's classes (`oceanOf`): land, the sea, any other water (rivers, estuaries, lakes). */
export const SEA_WATER = 1;
export const INLAND_WATER = 2;

/**
 * The sea's colour fading into rivers and lagoons that meet it: water of
 * the map that is not sea (`water` = INLAND_WATER) within `reach` pixels of
 * sea with a floor gets a floor rising from the shallowest band to the dry
 * edge, which the colour ramp draws as a fade into the plain water.
 * `seaAround` is the floored sea on a grid `margin` pixels wider on every
 * side than the tile (the neighbour tiles' part included), so the fade
 * runs on across tile edges; without it only the tile's own sea counts.
 */
export function fadeIntoRivers(heights: Float32Array, water: Uint8Array, size: number, reach: number, seaAround?: { mask: Uint8Array; margin: number }): Float32Array {
  const margin = seaAround?.margin ?? 0, wide = size + 2 * margin;
  const source = seaAround?.mask ?? Uint8Array.from(heights, (h, i) => (water[i] === SEA_WATER && h < SEA ? 1 : 0));
  const distance = chamfer(source, wide, reach);
  const out = heights.slice();
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    if (water[i] !== INLAND_WATER || out[i] < SEA) continue;
    const d = distance[(y + margin) * wide + x + margin];
    if (d < reach) out[i] = SHALLOW + (SEA - SHALLOW) * (d / reach);
  }
  return out;
}

/** Distance (pixels, chamfer 1/√2) to the nearest 1 of `mask`, up to `cap`. */
function chamfer(mask: Uint8Array, size: number, cap: number): Float32Array {
  const d = new Float32Array(mask.length);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? 0 : cap;
  const diagonal = Math.SQRT2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 1);
    if (y > 0) {
      v = Math.min(v, d[i - size] + 1);
      if (x > 0) v = Math.min(v, d[i - size - 1] + diagonal);
      if (x < size - 1) v = Math.min(v, d[i - size + 1] + diagonal);
    }
    d[i] = v;
  }
  for (let y = size - 1; y >= 0; y--) for (let x = size - 1; x >= 0; x--) {
    const i = y * size + x;
    let v = d[i];
    if (x < size - 1) v = Math.min(v, d[i + 1] + 1);
    if (y < size - 1) {
      v = Math.min(v, d[i + size] + 1);
      if (x < size - 1) v = Math.min(v, d[i + size + 1] + diagonal);
      if (x > 0) v = Math.min(v, d[i + size - 1] + diagonal);
    }
    d[i] = v;
  }
  return d;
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
    // Mapterhorn answers 404 over open sea (null); a dropped connection is
    // tried again and, failing, not kept (lib/tileFetch, option 3).
    const response = await fetchTile(RELIEF_URL.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)), { signal });
    if (!response) return null;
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
 * The map's own water on a tile: the vector tiles' "ocean" (SEA_WATER) and
 * every other water (INLAND_WATER: lakes, rivers, ponds are not sea), drawn
 * into the tile; 0 = land. null = unknown (no index, offline): then nothing
 * is cut.
 */
const oceans = new Kept<Uint8Array | null>(48);
function oceanOf(z: number, x: number, y: number): Promise<Uint8Array | null> {
  if (z > VECTOR_MAXZOOM) return Promise.resolve(null);
  return oceans.get(`${z}/${x}/${y}`, async () => {
    const template = await vectorTileTemplate();
    if (!template) return null;
    const response = await fetchTile(template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
    if (!response) return null;
    const water = new VectorTile(new PbfReader(new Uint8Array(await response.arrayBuffer()))).layers.water;
    const sea = new Uint8Array(SIZE * SIZE);
    if (!water) return sea;
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    const seaPath = new Path2D(), inland = new Path2D();
    for (let i = 0; i < water.length; i++) {
      const feature = water.feature(i);
      // 3 = polygon. Holes run the other way round, so "nonzero" leaves them out.
      if (feature.type !== 3) continue;
      const path = feature.properties.class === "ocean" ? seaPath : inland;
      for (const ring of feature.loadGeometry()) {
        ring.forEach((point, k) => (k ? path.lineTo(point.x, point.y) : path.moveTo(point.x, point.y)));
        path.closePath();
      }
    }
    const scale = SIZE / water.extent;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    // Other water red, the sea white over it: the sea wins where both are drawn.
    context.fillStyle = "#f00";
    context.fill(inland, "nonzero");
    context.fillStyle = "#fff";
    context.fill(seaPath, "nonzero");
    const rgba = context.getImageData(0, 0, SIZE, SIZE).data;
    for (let i = 0; i < sea.length; i++) sea[i] = rgba[i * 4 + 3] < 128 ? 0 : rgba[i * 4 + 1] >= 128 ? SEA_WATER : INLAND_WATER;
    return sea;
  }).catch(() => null);
}

/** How far off the drawn coast the coarse data's own coast may lie, in pixels of a zoom-`z` tile: ~3 pixels of the deepest stored level. */
const coastReach = (z: number) => 3 * 2 ** Math.max(0, z - SEAFLOOR_STORED_MAXZOOM);

/** How far the sea's colour fades into a river (metres), and the pixels that is on a zoom-`z` tile at `y`. */
const RIVER_FADE_M = 250;
const riverReach = (z: number, y: number) => Math.max(0, Math.min(96, Math.round(RIVER_FADE_M / metresPerPixelAt(z, y))));

/** Metres per pixel along a zoom-`z` tile row `y`. */
function metresPerPixelAt(z: number, y: number) {
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  return (40_075_016.686 * Math.cos(latitude)) / (SIZE * 2 ** z);
}

/**
 * The floored sea around a tile, `margin` pixels into its eight neighbours
 * (their map sea stands in for their floor: near a coast it has one), so a
 * river's fade does not stop at a tile edge. null when no neighbour's water
 * is known.
 */
async function seaAround(z: number, x: number, y: number, heights: Float32Array, water: Uint8Array, margin: number) {
  const wide = SIZE + 2 * margin, mask = new Uint8Array(wide * wide);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const k = j * SIZE + i;
    if (water[k] === SEA_WATER && heights[k] < SEA) mask[(j + margin) * wide + i + margin] = 1;
  }
  const n = 2 ** z;
  const sides = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [dx, dy] as const)).filter(([dx, dy]) => (dx || dy) && y + dy >= 0 && y + dy < n);
  const masks = await Promise.all(sides.map(([dx, dy]) => oceanOf(z, (x + dx + n) % n, y + dy)));
  sides.forEach(([dx, dy], s) => {
    const other = masks[s];
    if (!other) return;
    // The part of the neighbour inside the margin, in its own pixels.
    const i0 = dx < 0 ? SIZE - margin : 0, i1 = dx > 0 ? margin : SIZE;
    const j0 = dy < 0 ? SIZE - margin : 0, j1 = dy > 0 ? margin : SIZE;
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
      if (other[j * SIZE + i] !== SEA_WATER) continue;
      mask[(j + margin + dy * SIZE) * wide + i + margin + dx * SIZE] = 1;
    }
  });
  return { mask, margin };
}

/** Whether a tile lies in the depth build's area (outside it the sea has no floor to fade from). */
function inData(z: number, x: number, y: number): boolean {
  const [w, south, e, north] = SEAFLOOR_BOUNDS;
  const n = 2 ** z, west = (x / n) * 360 - 180, east = ((x + 1) / n) * 360 - 180;
  const top = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const bottom = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return east > w && west < e && top > south && bottom < north;
}

/** Whether inland water of `water` lies within `reach` pixels of the tile's edge (then its fade may come from a neighbour). */
function inlandNearEdge(water: Uint8Array, reach: number): boolean {
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    if (water[j * SIZE + i] !== INLAND_WATER) continue;
    if (i < reach || j < reach || i >= SIZE - reach || j >= SIZE - reach) return true;
  }
  return false;
}

/** Sea colour fading into the rivers of a tile (`fadeIntoRivers`), the neighbours' sea included where it may reach in. */
async function withRivers(z: number, x: number, y: number, heights: Float32Array, water: Uint8Array): Promise<Float32Array> {
  const reach = riverReach(z, y);
  if (reach < 2 || !water.includes(INLAND_WATER)) return heights;
  const around = inlandNearEdge(water, reach) ? await seaAround(z, x, y, heights, water, reach) : undefined;
  return fadeIntoRivers(heights, water, SIZE, reach, around);
}

const fittedHeights = new Kept<Float32Array>(64);
/**
 * A tile's heights as the map shows them: the stored tile, or one built from
 * the coarser one and the relief, then cut to the map's sea, and the sea's
 * colour faded into its rivers. A tile with no depth needs no cut, and asks
 * for its vector tile only if it has water at 0 m (a river mouth beside a
 * neighbour's sea).
 */
function fitted(z: number, x: number, y: number): Promise<Float32Array> {
  return fittedHeights.get(`${z}/${x}/${y}`, async () => {
    const reach = coastReach(z);
    const own = await storedDecoded(z, x, y);
    let heights: Float32Array;
    if (own) heights = own;
    else {
      const [sea, land] = await Promise.all([fromCoarser(z, x, y), relief(z, x, y).catch(() => null)]);
      const ocean = sea?.some((h) => h < SEA) ? await oceanOf(z, x, y) : null;
      heights = mergeSeaLand(sea, land, SIZE * SIZE, ocean);
    }
    const deep = heights.some((h) => h < SEA);
    const mouth = !deep && riverReach(z, y) >= 2 && inData(z, x, y) && heights.some((h) => Math.abs(h) <= 0.5);
    const water = deep || mouth ? await oceanOf(z, x, y) : null;
    if (!water) return heights;
    return withRivers(z, x, y, deep ? fitToSea(heights, water, SIZE, reach) : heights, water);
  });
}

/*
 * The tilted Karte's shape (2026-12-28, owner's pick "G4 Land flacher, Meer
 * tief" + "K3 K2 und weicher Fluss" from the coast-rounding draft): the land
 * looked jagged at the seafloor's ×2 and fell into the sea as a wall. The
 * terrain alone (not the colours, not the depth readout) gets:
 * - the land at ×1.3 and the seafloor at ×2 under one exaggeration of 2:
 *   land heights × 0.65, sliding to × 1 over the first 6 m of depth;
 * - a light rounding (Gaussian, σ ≈ 15 m; nothing below half a pixel);
 * - the sea's depth ramping in over its first 200 m from the shore (from the
 *   shallowest band, smoothstep), and the land rounding into the water over
 *   its last 60 m; a cliff (over 25 m, close to the water) keeps half.
 */
export const TERRAIN_LAND_SHARE = 1.3 / 2;
const SLIDE_DEPTH_M = 6;
const ROUND_SIGMA_M = 15;
const RAMP_M = 200;
const SHORE_M = 60;
const CLIFF_M = 25;
const smoothstep = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/** The margin (pixels) a tile needs from its neighbours for `shapeTerrain` at `metresPerPixel`. */
export function terrainMargin(metresPerPixel: number): number {
  const sigma = ROUND_SIGMA_M / metresPerPixel;
  const coast = Math.max(RAMP_M, SHORE_M * 1.5) / metresPerPixel;
  return Math.min(64, Math.ceil(Math.max(coast >= 1 ? coast : 0, sigma >= 0.5 ? 3 * sigma : 0)) + 1);
}

/**
 * Heights shaped for the tilted Karte (see above). `wide` is the tile with
 * `margin` pixels of its neighbours on every side (a grid of size + 2·margin),
 * so the shape runs on across tile edges; the result is the tile alone.
 */
export function shapeTerrain(wide: Float32Array, size: number, margin: number, metresPerPixel: number): Float32Array {
  const w = size + 2 * margin, n = w * w;
  const h = wide.slice();
  const ramp = RAMP_M / metresPerPixel, shore = SHORE_M / metresPerPixel;
  if (ramp >= 1) {
    // In the sea: pixels to anything not sea; on land: pixels to any water.
    const fromShore = chamfer(Uint8Array.from(wide, (v) => (v < SEA ? 0 : 1)), w, ramp + 1);
    const fromWater = chamfer(Uint8Array.from(wide, (v) => (v > 0.5 ? 0 : 1)), w, shore * 1.5 + 1);
    for (let i = 0; i < n; i++) {
      const v = wide[i];
      if (v < SHALLOW) {
        // Below the shallowest band only: a river's fade above it stays.
        h[i] = SHALLOW + (v - SHALLOW) * smoothstep(fromShore[i] / ramp);
      } else if (v > 0.5 && shore >= 1) {
        const t = smoothstep(fromWater[i] / shore);
        const cliff = v > CLIFF_M && fromWater[i] < shore * 1.5;
        h[i] = v * (cliff ? 0.5 + 0.5 * t : t);
      }
    }
  }
  const rounded = blur(h, w, ROUND_SIGMA_M / metresPerPixel);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = rounded[(y + margin) * w + x + margin];
    out[y * size + x] = v * (v >= 0 ? TERRAIN_LAND_SHARE : TERRAIN_LAND_SHARE + (1 - TERRAIN_LAND_SHARE) * smoothstep(-v / SLIDE_DEPTH_M));
  }
  return out;
}

/** A separable Gaussian of `sigma` pixels, edges clamped; below half a pixel the heights stay. */
function blur(src: Float32Array, size: number, sigma: number): Float32Array {
  if (sigma < 0.5) return src;
  const r = Math.ceil(sigma * 3), kernel = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let k = -r; k <= r; k++) sum += kernel[k + r] = Math.exp(-(k * k) / (2 * sigma * sigma));
  for (let k = 0; k < kernel.length; k++) kernel[k] /= sum;
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += src[y * size + Math.min(size - 1, Math.max(0, x + k))] * kernel[k + r];
    tmp[y * size + x] = v;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0;
    for (let k = -r; k <= r; k++) v += tmp[Math.min(size - 1, Math.max(0, y + k)) * size + x] * kernel[k + r];
    out[y * size + x] = v;
  }
  return out;
}

/** The fitted tile with `margin` pixels of its eight neighbours around it (a missing one repeats the tile's edge). */
async function fittedWide(z: number, x: number, y: number, margin: number): Promise<Float32Array> {
  const n = 2 ** z, w = SIZE + 2 * margin;
  const own = await fitted(z, x, y);
  if (!margin) return own;
  const around = await Promise.all([-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) =>
    (dx || dy) && y + dy >= 0 && y + dy < n ? fitted(z, (x + dx + n) % n, y + dy).catch(() => null) : Promise.resolve(dx || dy ? null : own))));
  const out = new Float32Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
    const gx = i - margin, gy = j - margin;
    const dx = gx < 0 ? -1 : gx >= SIZE ? 1 : 0, dy = gy < 0 ? -1 : gy >= SIZE ? 1 : 0;
    const tile = around[(dy + 1) * 3 + dx + 1];
    out[j * w + i] = tile
      ? tile[(gy - dy * SIZE) * SIZE + gx - dx * SIZE]
      : own[Math.min(SIZE - 1, Math.max(0, gy)) * SIZE + Math.min(SIZE - 1, Math.max(0, gx))];
  }
  return out;
}

const terrainHeights = new Kept<Float32Array>(24);
function shapedTerrain(z: number, x: number, y: number): Promise<Float32Array> {
  return terrainHeights.get(`${z}/${x}/${y}`, async () => {
    const mpp = metresPerPixelAt(z, y);
    const margin = terrainMargin(mpp);
    return shapeTerrain(await fittedWide(z, x, y, margin), SIZE, margin, mpp);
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

addProtocol("seafloor", (params) => heightsTile(params.url, fitted));
addProtocol("seafloorterrain", (params) => heightsTile(params.url, shapedTerrain));

async function heightsTile(url: string, heightsOf: (z: number, x: number, y: number) => Promise<Float32Array>) {
  const [z, x, y] = parse(url);
  if (z > SEAFLOOR_COLOUR_MAXZOOM) throw new Error("beyond the seafloor zoom");
  const heights = await heightsOf(z, x, y);
  if (!heights.some((h) => h !== 0)) {
    flat ??= toBitmap(new Float32Array(SIZE * SIZE));
    // A fresh copy: MapLibre may close what it is handed.
    return { data: await createImageBitmap(await flat) };
  }
  return { data: await toBitmap(heights) };
}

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
