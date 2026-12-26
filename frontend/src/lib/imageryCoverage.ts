/**
 * Which Esri World Imagery tiles exist (2026-12-26, "eine Hälfte dunkler und
 * verpixelt"). Esri's mosaic reaches different depths in different places —
 * measured: Dakhla to z17, Cabarete z18, Fehmarn/Sylt z19, Tarifa z20 — and a
 * missing tile answers 404 without CORS headers, so a fetch cannot tell it
 * from a dropped connection. Esri's `tilemap` endpoint (CORS open) answers,
 * for a block of tiles, which of them exist: with it a real gap is filled
 * from a coarser image, a network failure is retried instead, and the map
 * can stop zooming where the pictures stop.
 * No maplibre-gl import here.
 */

const TILEMAP_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tilemap";

/** Tiles per side of one tilemap request: one answer covers a whole area. */
const BLOCK = 32;
/** Esri has imagery everywhere down to here: no need to ask. */
export const IMAGERY_EVERYWHERE_UNTIL = 13;
/** The deepest level Esri ever serves. */
export const IMAGERY_DEEPEST = 20;

interface Block { left: number; top: number; width: number; height: number; data: number[] }

const blocks = new Map<string, Promise<Block | null>>();
const BLOCKS_KEEP = 96;

async function fetchBlock(z: number, top: number, left: number, size: number): Promise<Block | null> {
  try {
    const response = await fetch(`${TILEMAP_URL}/${z}/${top}/${left}/${size}/${size}`);
    if (!response.ok) return null;
    const body = await response.json() as { data?: number[]; location?: Partial<Block>; valid?: boolean };
    const location = body.location;
    if (!Array.isArray(body.data) || !location || typeof location.left !== "number" || typeof location.top !== "number"
      || typeof location.width !== "number" || typeof location.height !== "number") return null;
    return { left: location.left, top: location.top, width: location.width, height: location.height, data: body.data };
  } catch {
    return null;
  }
}

function block(z: number, x: number, y: number): Promise<Block | null> {
  const size = Math.min(BLOCK, 2 ** z);
  const left = Math.floor(x / size) * size;
  const top = Math.floor(y / size) * size;
  const key = `${z}/${top}/${left}`;
  let entry = blocks.get(key);
  if (!entry) {
    entry = fetchBlock(z, top, left, size);
    blocks.set(key, entry);
    // A failed answer is not kept: the next tile asks again.
    void entry.then((result) => { if (!result && blocks.get(key) === entry) blocks.delete(key); });
    if (blocks.size > BLOCKS_KEEP) blocks.delete(blocks.keys().next().value!);
  }
  return entry;
}

/**
 * Whether Esri has a picture for tile (z, x, y): true, false, or undefined
 * when the tilemap could not be read (then nothing is known).
 */
export async function imageryTileExists(z: number, x: number, y: number): Promise<boolean | undefined> {
  if (z <= IMAGERY_EVERYWHERE_UNTIL) return true;
  if (z > IMAGERY_DEEPEST) return false;
  const answer = await block(z, x, y);
  if (!answer) return undefined;
  const column = x - answer.left;
  const row = y - answer.top;
  if (column < 0 || row < 0 || column >= answer.width || row >= answer.height) return undefined;
  const value = answer.data[row * answer.width + column];
  return value === undefined ? undefined : value === 1;
}

function tileAt(lat: number, lon: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const y = Math.floor(((1 - Math.asinh(Math.tan((clamped * Math.PI) / 180)) / Math.PI) / 2) * n);
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/**
 * The deepest level with a real picture at this point, from `deepest` down;
 * undefined when the tilemap could not be read at all.
 */
export async function deepestImageryLevel(lat: number, lon: number, deepest = IMAGERY_DEEPEST): Promise<number | undefined> {
  const levels: number[] = [];
  for (let z = deepest; z > IMAGERY_EVERYWHERE_UNTIL; z -= 1) levels.push(z);
  const answers = await Promise.all(levels.map((z) => imageryTileExists(z, ...tileAt(lat, lon, z))));
  for (let index = 0; index < levels.length; index += 1) {
    if (answers[index] === true) return levels[index];
    // Unknown above the first real picture: better no limit than a wrong one.
    if (answers[index] === undefined) return undefined;
  }
  return IMAGERY_EVERYWHERE_UNTIL;
}

/** Exported for tests. */
export const __test = { blocks, tileAt };
