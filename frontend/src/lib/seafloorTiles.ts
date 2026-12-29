import { addProtocol } from "maplibre-gl";
import { SEAFLOOR_BOUNDS } from "./mapTileSources";

/**
 * The seafloor's tile addresses and its lazy registration (option 13,
 * 2026-12-29). The styles name these addresses on every map, but the code
 * that draws them — seafloorProtocol.ts with PMTiles and the vector-tile
 * decoder — loads on the first seafloor tile asked for, or a moment before:
 * `preloadSeafloor` when the Ebenen panel opens. Satellit alone never needs it.
 *
 * Import once, before a map with these tiles is created.
 */
export const SEAFLOOR_TILES = "seafloor://{z}/{x}/{y}";
export const DEPTH_LINES_TILES = "depthlines://{z}/{x}/{y}";
export const DEPTH_LINES_LAYER = "depth";
export const SEAFLOOR_FADE_TILES = "seafloorfade://{z}/{x}/{y}";
/** The tilted Karte's ground: the seafloor's heights shaped for the eye (`shapeTerrain`); colours and shading keep SEAFLOOR_TILES. */
export const SEAFLOOR_TERRAIN_TILES = "seafloorterrain://{z}/{x}/{y}";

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

let loading: Promise<typeof import("./seafloorProtocol")> | null = null;
/** The seafloor's code, loaded once. */
export function loadSeafloor() {
  loading ??= import("./seafloorProtocol").catch((error: unknown) => { loading = null; throw error; });
  return loading;
}
/** Loads the seafloor's code ahead, e.g. as the Ebenen panel opens. */
export function preloadSeafloor() { void loadSeafloor().catch(() => undefined); }

/** The depth (positive metres) at a place; null = land or no data. */
export async function seafloorDepthAt(longitude: number, latitude: number): Promise<number | null> {
  return (await loadSeafloor()).seafloorDepthAt(longitude, latitude);
}

for (const name of ["seafloor", "seafloorterrain", "seafloorfade", "depthlines"] as const) {
  addProtocol(name, async (params, abort) => (await loadSeafloor()).protocols[name](params, abort));
}
