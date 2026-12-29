import { classifyRings, VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { boxOf } from "./buildingFlow";
import { houseHeights, UNTAGGED_HEIGHT_M, type Coverage, type HouseInput } from "./heightRule";

/**
 * OpenFreeMap building tiles → single houses with a height (docs/buildings-3d.md).
 *
 * OpenFreeMap (planetiler) merges every house of one height in a tile into a
 * single multipolygon — 5,000 houses can be one feature. The rule needs each
 * house, so each outer ring with its holes becomes one house again. Pieces
 * are clipped to the tile, so a house cut by a tile edge is two pieces that
 * meet exactly instead of overlapping in the tile buffer.
 */

/** Zoom of the building tiles: the only one with heights. */
export const BUILDING_ZOOM = 14;
export const EARTH_CIRCUMFERENCE_M = 40_075_016.686;

export interface TileKey { x: number; y: number }

export interface House {
  /** Rings in tile units (0…extent), outer first. */
  rings: [number, number][][];
  /** Centre in world mercator (0…1). */
  mx: number;
  my: number;
  /** Footprint, m². */
  area: number;
  /** Tagged height or null; base height (building parts). */
  known: number | null;
  base: number;
  /** Outline whose parts are drawn instead (OSM building:part): counted, not drawn. */
  hidden: boolean;
  /** Cut by the tile edge. */
  edge: boolean;
  /** The footprint's box (buildingFlow.boxOf): half length and width in metres, the long side's angle (east = 0, counter-clockwise). */
  halfLength: number;
  halfWidth: number;
  angle: number;
}

export interface BuildingTile { x: number; y: number; extent: number; houses: House[] }

function ringArea(ring: [number, number][]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) sum += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return sum / 2;
}

/** Sutherland–Hodgman against the square [0, extent]². */
export function clipRing(ring: [number, number][], extent: number): [number, number][] {
  let points = ring;
  const edges: [(p: [number, number]) => boolean, (a: [number, number], b: [number, number]) => [number, number]][] = [
    [(p) => p[0] >= 0, (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= extent, (a, b) => [extent, a[1] + ((b[1] - a[1]) * (extent - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= 0, (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0]],
    [(p) => p[1] <= extent, (a, b) => [a[0] + ((b[0] - a[0]) * (extent - a[1])) / (b[1] - a[1]), extent]],
  ];
  for (const [inside, cut] of edges) {
    if (points.length < 3) return [];
    const next: [number, number][] = [];
    for (let i = 0; i < points.length; i += 1) {
      const current = points[i], previous = points[(i + points.length - 1) % points.length];
      if (inside(current)) {
        if (!inside(previous)) next.push(cut(previous, current));
        next.push(current);
      } else if (inside(previous)) next.push(cut(previous, current));
    }
    points = next;
  }
  return points.length >= 3 ? points : [];
}

/** Metres per tile unit at a tile row (web mercator). */
export function metresPerUnit(y: number, extent: number, zoom = BUILDING_ZOOM): number {
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** zoom)));
  return (EARTH_CIRCUMFERENCE_M * Math.cos(latitude)) / 2 ** zoom / extent;
}

export function decodeBuildingTile(bytes: Uint8Array, x: number, y: number, zoom = BUILDING_ZOOM): BuildingTile {
  const layer = new VectorTile(new PbfReader(bytes)).layers.building;
  if (!layer) return { x, y, extent: 4096, houses: [] };
  const extent = layer.extent;
  const unit = metresPerUnit(y, extent, zoom);
  const n = 2 ** zoom;
  const houses: House[] = [];
  for (let i = 0; i < layer.length; i += 1) {
    const feature = layer.feature(i);
    if (feature.type !== 3) continue;
    const height = Number(feature.properties.render_height ?? UNTAGGED_HEIGHT_M);
    const base = Number(feature.properties.render_min_height ?? 0);
    const known = height === UNTAGGED_HEIGHT_M && base === 0 ? null : height;
    const hidden = feature.properties.hide_3d === true || feature.properties.hide_3d === "true";
    for (const polygon of classifyRings(feature.loadGeometry())) {
      const rings: [number, number][][] = [];
      let edge = false;
      for (const ring of polygon) {
        const points = ring.map((p) => [p.x, p.y] as [number, number]);
        const clipped = clipRing(points, extent);
        if (clipped.length !== points.length || clipped.some((p, k) => p[0] !== points[k][0] || p[1] !== points[k][1])) edge = true;
        if (clipped.length >= 3) rings.push(clipped);
        else if (!rings.length) break;
      }
      if (!rings.length) continue;
      const outer = rings[0];
      const signed = ringArea(outer);
      let area = Math.abs(signed);
      for (let k = 1; k < rings.length; k += 1) area -= Math.abs(ringArea(rings[k]));
      area = Math.max(0, area) * unit * unit;
      if (area <= 0) continue;
      // The box in metres, north up (tile y runs south); its centre is the house's.
      const box = boxOf(outer.map(([px, py]) => [px * unit, -py * unit] as [number, number]));
      const cx = box.cx / unit, cy = -box.cy / unit;
      houses.push({ rings, mx: (x + cx / extent) / n, my: (y + cy / extent) / n, area, known, base, hidden, edge, halfLength: box.halfLength, halfWidth: box.halfWidth, angle: box.angle });
    }
  }
  return { x, y, extent, houses };
}

/** Heights for the houses of `tiles`, counting their neighbours across every tile given. */
export function heightsFor(tiles: BuildingTile[], zoom = BUILDING_ZOOM): Float32Array[] {
  if (!tiles.length) return [];
  // A local plane in metres around the tiles' middle.
  const n = 2 ** zoom;
  const midY = tiles.reduce((sum, t) => sum + t.y, 0) / tiles.length;
  const metresPerWorld = metresPerUnit(midY, 1, zoom) * n;
  const inputs: HouseInput[] = [];
  const rects: Coverage["rects"] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const tile of tiles) {
    const x0 = (tile.x / n) * metresPerWorld, y0 = (tile.y / n) * metresPerWorld;
    const x1 = ((tile.x + 1) / n) * metresPerWorld, y1 = ((tile.y + 1) / n) * metresPerWorld;
    rects.push({ x0, y0, x1, y1 });
    minX = Math.min(minX, x0); minY = Math.min(minY, y0); maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1);
    for (const house of tile.houses) inputs.push({ x: house.mx * metresPerWorld, y: house.my * metresPerWorld, area: house.area, known: house.known, edge: house.edge });
  }
  const all = houseHeights(inputs, { minX, minY, maxX, maxY, rects });
  const out: Float32Array[] = [];
  let offset = 0;
  for (const tile of tiles) { out.push(all.subarray(offset, offset + tile.houses.length)); offset += tile.houses.length; }
  return out;
}

/** Tile units → longitude/latitude. */
export function toLngLat(tile: BuildingTile, px: number, py: number, zoom = BUILDING_ZOOM): [number, number] {
  const n = 2 ** zoom;
  const wx = (tile.x + px / tile.extent) / n, wy = (tile.y + py / tile.extent) / n;
  return [wx * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * wy))) * 180) / Math.PI];
}

/** The building tiles covering a mercator box, plus `ring` tiles around it. */
export function tilesCovering(west: number, north: number, east: number, south: number, ring = 0, zoom = BUILDING_ZOOM): TileKey[] {
  const n = 2 ** zoom;
  const x0 = Math.floor(west * n) - ring, x1 = Math.floor(east * n) + ring;
  const y0 = Math.max(0, Math.floor(north * n) - ring), y1 = Math.min(n - 1, Math.floor(south * n) + ring);
  const out: TileKey[] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push({ x: ((x % n) + n) % n, y });
  return out;
}
