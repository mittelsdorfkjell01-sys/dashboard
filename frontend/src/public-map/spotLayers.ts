import type { GeoJSONSource, LayerSpecification, LngLatLike, Map as MapLibreMap, PointLike } from "maplibre-gl";
import type { Spot } from "../lib/types";
import { clusterSize } from "./spotImages";

/**
 * The spots as MapLibre layers (2026-12-03), above the colour field and
 * the place names and below nothing. Before they were DOM buttons that
 * React re-projected on every camera frame (SpotMarks); MapLibre now moves
 * them with the map on its own. Until 2026-12-05 they lived in a second,
 * transparent names map; since stage 2 in the one map. Keyboard and screen readers reach them
 * through SpotKeyList, which lists what these layers show.
 *
 * Same behaviour as before: groups dissolve into single spots from shared
 * (256 px) zoom 8, the catchment is 44 px at that scale, names appear on the
 * Spots map from shared zoom 10, the chosen spot is always drawn (on top,
 * never inside a group) with its name in every mode.
 */

const SOURCE = "swd-spots";
const SELECTED_SOURCE = "swd-spot-selected";
export const SPOT_LAYER = {
  cluster: "swd-spot-cluster",
  dot: "swd-spot-dot",
  name: "swd-spot-name",
  selected: "swd-spot-selected",
  selectedName: "swd-spot-selected-name",
} as const;
const HIT_LAYERS = [SPOT_LAYER.selected, SPOT_LAYER.dot, SPOT_LAYER.cluster];

/** Groups dissolve into single spots from this shared (Leaflet) zoom on. */
const SINGLES_FROM_ZOOM = 8;
/** In Spots mode, names appear from this shared zoom. */
const NAME_MIN_ZOOM = 10;
/** Shared zoom is Leaflet's 256 px convention, the canvas works in 512 px. */
const canvas = (sharedZoom: number) => sharedZoom - 1;

export type SpotKind = "plain" | "editorial" | "community";
export interface SpotLayerState {
  spots: Spot[];
  originsMixed: boolean;
  selected: { spot: Spot; image: string } | null;
  /** Spot names only on the Spots map (the chosen spot always). */
  spotsMode: boolean;
  /** Name ink: dark on the drawn map, white on imagery. */
  ink: "dark" | "light";
}

function kindOf(spot: Spot, originsMixed: boolean): SpotKind {
  if (!originsMixed) return "plain";
  return spot.origin === "community" ? "community" : "editorial";
}

function collection(state: SpotLayerState): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: state.spots.flatMap((spot) => spot.coords
      ? [{ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [spot.coords[1], spot.coords[0]] }, properties: { spotId: spot.id, kind: kindOf(spot, state.originsMixed) } }]
      : []),
  };
}

function selectedCollection(state: SpotLayerState): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const chosen = state.selected;
  return {
    type: "FeatureCollection",
    features: chosen?.spot.coords
      ? [{ type: "Feature", geometry: { type: "Point", coordinates: [chosen.spot.coords[1], chosen.spot.coords[0]] }, properties: { spotId: chosen.spot.id, image: chosen.image } }]
      : [],
  };
}

const notSelected = (state: SpotLayerState) => ["!=", ["get", "spotId"], state.selected?.spot.id ?? ""];

function layers(state: SpotLayerState): LayerSpecification[] {
  const nameImage = ["concat", `swd-name:${state.ink}:`, ["get", "spotId"]];
  const fixed = { "icon-allow-overlap": true, "icon-ignore-placement": true } as const;
  return [
    {
      id: SPOT_LAYER.cluster, type: "symbol", source: SOURCE, filter: ["has", "point_count"],
      layout: { ...fixed, "icon-image": ["concat", "swd-cluster:", ["to-string", ["get", "point_count"]]] },
    },
    {
      id: SPOT_LAYER.dot, type: "symbol", source: SOURCE,
      filter: ["all", ["!", ["has", "point_count"]], notSelected(state)],
      layout: { ...fixed, "icon-image": ["match", ["get", "kind"], "editorial", "swd-dot-editorial", "community", "swd-dot-community", "swd-dot"] },
    },
    {
      // A name may give way to another name, never a dot to a name.
      id: SPOT_LAYER.name, type: "symbol", source: SOURCE, minzoom: canvas(NAME_MIN_ZOOM),
      filter: ["all", ["!", ["has", "point_count"]], notSelected(state)],
      layout: { visibility: state.spotsMode ? "visible" : "none", "icon-image": nameImage, "icon-anchor": "top", "icon-offset": [0, 12], "icon-padding": 2 },
    },
    {
      id: SPOT_LAYER.selected, type: "symbol", source: SELECTED_SOURCE,
      layout: { ...fixed, "icon-image": ["get", "image"] },
    },
    {
      id: SPOT_LAYER.selectedName, type: "symbol", source: SELECTED_SOURCE,
      layout: { ...fixed, "icon-image": nameImage, "icon-anchor": "top", "icon-offset": [0, 17] },
    },
  ] as LayerSpecification[];
}

/** Adds the spot sources and layers to a freshly loaded names style. */
export function installSpotLayers(map: MapLibreMap, state: SpotLayerState) {
  if (map.getSource(SOURCE)) return;
  map.addSource(SOURCE, {
    type: "geojson", data: collection(state), cluster: true,
    // 44 px at shared zoom = 22 px on the 512 px canvas; groups up to shared 7.
    clusterRadius: 22, clusterMaxZoom: canvas(SINGLES_FROM_ZOOM) - 1,
  });
  map.addSource(SELECTED_SOURCE, { type: "geojson", data: selectedCollection(state) });
  for (const layer of layers(state)) map.addLayer(layer);
}

/** Pushes a changed state into installed layers. */
export function updateSpotLayers(map: MapLibreMap, state: SpotLayerState, changed: { spots?: boolean; selected?: boolean; mode?: boolean }) {
  const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (!source) return;
  if (changed.spots) source.setData(collection(state));
  if (changed.selected) {
    (map.getSource(SELECTED_SOURCE) as GeoJSONSource).setData(selectedCollection(state));
    map.setFilter(SPOT_LAYER.dot, ["all", ["!", ["has", "point_count"]], notSelected(state)] as never);
    map.setFilter(SPOT_LAYER.name, ["all", ["!", ["has", "point_count"]], notSelected(state)] as never);
  }
  if (changed.mode) map.setLayoutProperty(SPOT_LAYER.name, "visibility", state.spotsMode ? "visible" : "none");
}

export type SpotMark =
  | { kind: "spot"; spotId: string; lngLat: [number, number] }
  | { kind: "cluster"; clusterId: number; count: number; lngLat: [number, number] };

function markOf(feature: GeoJSON.Feature): SpotMark | null {
  if (feature.geometry.type !== "Point") return null;
  const lngLat = feature.geometry.coordinates as [number, number];
  const props = feature.properties ?? {};
  if (props.cluster) return { kind: "cluster", clusterId: Number(props.cluster_id), count: Number(props.point_count), lngLat };
  return typeof props.spotId === "string" ? { kind: "spot", spotId: props.spotId, lngLat } : null;
}

/** The mark under a tap, nearest first: a dot answers within 22 px (the old
 *  44 px button), a group within its radius plus 8 px. */
export function spotMarkAt(map: MapLibreMap, point: { x: number; y: number }): SpotMark | null {
  if (!map.getLayer(SPOT_LAYER.dot)) return null;
  const box: [PointLike, PointLike] = [[point.x - 30, point.y - 30], [point.x + 30, point.y + 30]];
  let best: { mark: SpotMark; distance: number } | null = null;
  for (const feature of map.queryRenderedFeatures(box, { layers: HIT_LAYERS })) {
    const mark = markOf(feature);
    if (!mark) continue;
    const at = map.project(mark.lngLat);
    const distance = Math.hypot(at.x - point.x, at.y - point.y);
    const reach = mark.kind === "cluster" ? clusterSize(mark.count) / 2 + 8 : 22;
    // The chosen spot is drawn on top, so it wins a tie.
    const score = feature.layer.id === SPOT_LAYER.selected ? distance - 1 : distance;
    if (distance <= reach && (!best || score < best.distance)) best = { mark, distance: score };
  }
  return best?.mark ?? null;
}

/** What the layers show right now, in reading order (top to bottom, then
 *  left to right) — the keyboard list follows it. */
export function visibleSpotMarks(map: MapLibreMap): SpotMark[] {
  if (!map.getLayer(SPOT_LAYER.dot)) return [];
  const seen = new Set<string>();
  const marks: Array<SpotMark & { x: number; y: number }> = [];
  for (const feature of map.queryRenderedFeatures({ layers: HIT_LAYERS })) {
    const mark = markOf(feature);
    if (!mark) continue;
    const key = mark.kind === "cluster" ? `c${mark.clusterId}` : mark.spotId;
    if (seen.has(key)) continue;
    seen.add(key);
    const at = map.project(mark.lngLat);
    marks.push({ ...mark, x: at.x, y: at.y });
  }
  marks.sort((a, b) => Math.round(a.y / 24) - Math.round(b.y / 24) || a.x - b.x);
  return marks.map(({ x: _x, y: _y, ...mark }) => mark as SpotMark);
}

/** Where a tap on a group flies to (2026-12-06): close enough that all its
 *  spots just fit the view — a group of two lands about where a single spot
 *  tap does — never closer than `maxZoom` (the single-spot zoom) and never
 *  less close than where the group splits. Before, it stopped at the split. */
export async function clusterCamera(
  map: MapLibreMap,
  clusterId: number,
  maxZoom: number,
): Promise<{ center: LngLatLike; zoom: number }> {
  const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (!source) throw new Error("spot source missing");
  const [expansion, leaves] = await Promise.all([
    source.getClusterExpansionZoom(clusterId),
    source.getClusterLeaves(clusterId, Infinity, 0),
  ]);
  const points = leaves.flatMap((leaf) => leaf.geometry.type === "Point" ? [leaf.geometry.coordinates as [number, number]] : []);
  if (!points.length) throw new Error("empty group");
  const lngs = points.map((point) => point[0]);
  const lats = points.map((point) => point[1]);
  const bounds: [[number, number], [number, number]] = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
  const fit = map.cameraForBounds(bounds, { padding: 80, maxZoom });
  const center = fit?.center ?? points[0];
  const zoom = Math.min(maxZoom, Math.max(expansion, fit?.zoom ?? expansion));
  return { center, zoom };
}
