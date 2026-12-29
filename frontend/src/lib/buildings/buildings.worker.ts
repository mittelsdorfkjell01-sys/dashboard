/// <reference lib="webworker" />
import { fetchTile } from "../tileFetch";
import { buildField, type BuildingField } from "./buildingFlow";
import { decodeBuildingTile, EARTH_CIRCUMFERENCE_M, heightsFor, toLngLat, type BuildingTile, type TileKey } from "./buildingTiles";

/**
 * Off the main thread: loads the building tiles, applies the height rule
 * across the shown tiles and their neighbours, and returns the shown houses
 * as GeoJSON (for the 3D layer) and as the particles' obstacle field.
 */

export interface BuildingsRequest {
  id: number;
  /** Tile URL template ({z}/{x}/{y}). */
  url: string;
  zoom: number;
  shown: TileKey[];
  /** Shown + one ring: counted for the neighbourhood, not drawn. */
  counted: TileKey[];
}

export interface BuildingsResponse {
  id: number;
  geojson: GeoJSON.FeatureCollection<GeoJSON.Polygon, { h: number; b: number }>;
  field: BuildingField | null;
}

const MAX_TILES = 64;
const tiles = new Map<string, Promise<BuildingTile | null>>();

function load(url: string, zoom: number, key: TileKey): Promise<BuildingTile | null> {
  const id = `${key.x}/${key.y}`;
  const known = tiles.get(id);
  if (known) { tiles.delete(id); tiles.set(id, known); return known; }
  const pending = fetchTile(url.replace("{z}", String(zoom)).replace("{x}", String(key.x)).replace("{y}", String(key.y)))
    .then(async (response) => (response ? decodeBuildingTile(new Uint8Array(await response.arrayBuffer()), key.x, key.y, zoom) : null))
    .catch(() => null);
  tiles.set(id, pending);
  // A failed tile is asked for again next time.
  void pending.then((tile) => { if (!tile) tiles.delete(id); });
  while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value as string);
  return pending;
}

let latest = 0;

self.onmessage = async (event: MessageEvent<BuildingsRequest>) => {
  const request = event.data;
  latest = request.id;
  const loaded = await Promise.all(request.counted.map((key) => load(request.url, request.zoom, key)));
  if (request.id !== latest) return;
  const counted = loaded.filter((tile): tile is BuildingTile => tile !== null);
  const heights = heightsFor(counted, request.zoom);
  const shownKeys = new Set(request.shown.map((key) => `${key.x}/${key.y}`));
  const features: BuildingsResponse["geojson"]["features"] = [];
  const obstacles: number[] = [];
  counted.forEach((tile, t) => {
    if (!shownKeys.has(`${tile.x}/${tile.y}`)) return;
    tile.houses.forEach((house, k) => {
      const h = heights[t][k];
      if (house.hidden || !(h > house.base)) return;
      const rings = house.rings.map((ring) => {
        const out = ring.map(([px, py]) => toLngLat(tile, px, py, request.zoom));
        const first = out[0], last = out[out.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) out.push(first);
        return out;
      });
      features.push({ type: "Feature", properties: { h, b: house.base }, geometry: { type: "Polygon", coordinates: rings } });
      // The obstacle: metres → mercator at the house's latitude.
      const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * house.my)));
      const metresPerMercator = EARTH_CIRCUMFERENCE_M * Math.cos(latitude);
      obstacles.push(house.mx, house.my, (h - house.base) / metresPerMercator, house.halfLength / metresPerMercator, house.halfWidth / metresPerMercator, Math.cos(house.angle), Math.sin(house.angle));
    });
  });
  const midLatitude = counted.length ? Math.atan(Math.sinh(Math.PI * (1 - (2 * (counted[0].y + 0.5)) / 2 ** request.zoom))) : 0;
  const metresPerMercator = EARTH_CIRCUMFERENCE_M * Math.cos(midLatitude);
  const field = buildField(Float64Array.from(obstacles), 30 / metresPerMercator, metresPerMercator);
  const response: BuildingsResponse = { id: request.id, geojson: { type: "FeatureCollection", features }, field };
  const transfer: Transferable[] = field ? [field.houses.buffer, field.start.buffer, field.index.buffer] : [];
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(response, transfer);
};

