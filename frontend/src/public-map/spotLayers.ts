import type { GeoJSONSource, LayerSpecification, Map as MapLibreMap, PointLike, ExpressionSpecification } from "maplibre-gl";
import type { Spot } from "../lib/types";
import { clusterSize } from "./spotImages";
import { NO_TONE } from "./spotTones";

/**
 * The spots as MapLibre layers (2026-12-03), above the colour field and
 * the place names and below nothing. Before they were DOM buttons that
 * React re-projected on every camera frame (SpotMarks); MapLibre now moves
 * them with the map on its own. Until 2026-12-05 they lived in a second,
 * transparent names map; since stage 2 in the one map. Keyboard and screen readers reach them
 * through SpotKeyList, which lists what these layers show.
 *
 * Groups hold as long as their spots would overlap (2026-12-04, before they
 * dissolved at a fixed shared zoom 8 and left the dots on top of each other);
 * the catchment is 44 px at shared scale. Names appear on the Spots map from
 * shared zoom 8 (2026-12-04, before 10) and never cover a dot or group: those enter the collision
 * index and are placed first, a name without room is left out. The chosen
 * spot is always drawn (on top, never inside a group) with its name in every
 * mode. While a tapped group blooms (clusterBloom.ts) its spots are `held`:
 * kept out of every layer until the overlay hands them back.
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

/** Groups form up to this canvas zoom, one under the map's deepest (13). */
const CLUSTER_MAX_ZOOM = 12;
/** In Spots mode, names appear from this shared zoom: a stretch of coast
 *  (2026-12-04, user decision; before 10, which read as too late). Safe this
 *  far out because a name never covers a mark and is left out without room. */
const NAME_MIN_ZOOM = 8;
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
  /** Spots of a blooming group, drawn by the overlay instead. */
  held?: ReadonlySet<string> | null;
  /** The chosen spot's card carries its name (2026-12-26), so the name under
   *  its dot steps aside; maps without the card keep it. */
  callout?: boolean;
  /** Core colour per spot id (spotTones.ts); missing = the ink core. */
  tones?: ReadonlyMap<string, string> | null;
}

function kindOf(spot: Spot, originsMixed: boolean): SpotKind {
  if (!originsMixed) return "plain";
  return spot.origin === "community" ? "community" : "editorial";
}

function collection(state: SpotLayerState): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: state.spots.flatMap((spot) => spot.coords
      ? [{ type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [spot.coords[1], spot.coords[0]] }, properties: { spotId: spot.id, kind: kindOf(spot, state.originsMixed), held: state.held?.has(spot.id) ? 1 : 0, tone: (state.tones?.get(spot.id) ?? NO_TONE).replace("#", "") } }]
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
/** Not held by a bloom: a dot's own flag, a group's sum of its spots' flags. */
const free = ["==", ["get", "held"], 0];
const singleFilter = (state: SpotLayerState) => ["all", ["!", ["has", "point_count"]], notSelected(state), free];

const nameImageOf = (state: SpotLayerState): ExpressionSpecification => ["concat", `swd-name:${state.ink}:`, ["get", "spotId"]];

function layers(state: SpotLayerState): LayerSpecification[] {
  const nameImage = nameImageOf(state);
  // Marks always show (allow-overlap) but take up room (no ignore-placement),
  // so the names, placed after them, keep off them (2026-12-04). No extra
  // padding (the default is 2 px): the image's halo margin is room enough.
  const mark = { "icon-allow-overlap": true, "icon-padding": 0 } as const;
  return [
    {
      // Lowest layer, placed last: a name gives way to every mark and to
      // another name, never a mark to a name. Hidden while the camera moves
      // on its own (`showSpotNames`), back with a short fade.
      id: SPOT_LAYER.name, type: "symbol", source: SOURCE, minzoom: canvas(NAME_MIN_ZOOM),
      filter: singleFilter(state),
      // Each mark's collision box includes its halo margin (6 px round the
      // dot), so the name starts just below its own dot's box — at 12 px it
      // met its own dot and was never shown (2026-12-04). Per kind, so the
      // visible gap is the same ~11 px under every dot.
      layout: {
        visibility: state.spotsMode ? "visible" : "none", "icon-image": nameImage, "icon-anchor": "top", "icon-padding": 1,
        "icon-offset": ["match", ["get", "kind"], "editorial", ["literal", [0, 19]], "community", ["literal", [0, 17]], ["literal", [0, 18]]],
      },
      paint: { "icon-opacity": 1, "icon-opacity-transition": { duration: 200, delay: 0 } },
    },
    {
      id: SPOT_LAYER.cluster, type: "symbol", source: SOURCE, filter: ["all", ["has", "point_count"], free],
      layout: { ...mark, "icon-image": ["concat", "swd-cluster:", ["to-string", ["get", "point_count"]]] },
    },
    {
      id: SPOT_LAYER.dot, type: "symbol", source: SOURCE,
      filter: singleFilter(state),
      layout: { ...mark, "icon-image": ["concat", "swd-dot:", ["get", "kind"], ":", ["get", "tone"]] },
    },
    {
      id: SPOT_LAYER.selected, type: "symbol", source: SELECTED_SOURCE,
      layout: { ...mark, "icon-image": ["get", "image"] },
    },
    {
      id: SPOT_LAYER.selectedName, type: "symbol", source: SELECTED_SOURCE,
      layout: { ...mark, visibility: state.callout ? "none" : "visible", "icon-image": nameImage, "icon-anchor": "top", "icon-offset": [0, 17] },
    },
  ] as LayerSpecification[];
}

/** Adds the spot sources and layers to a freshly loaded names style. */
export function installSpotLayers(map: MapLibreMap, state: SpotLayerState) {
  if (map.getSource(SOURCE)) return;
  map.addSource(SOURCE, {
    type: "geojson", data: collection(state), cluster: true,
    // 44 px at shared zoom = 22 px on the 512 px canvas.
    clusterRadius: 22, clusterMaxZoom: CLUSTER_MAX_ZOOM,
    clusterProperties: { held: ["+", ["get", "held"]] },
  });
  map.addSource(SELECTED_SOURCE, { type: "geojson", data: selectedCollection(state) });
  for (const layer of layers(state)) map.addLayer(layer);
}

/** Pushes a changed state into installed layers. */
export function updateSpotLayers(map: MapLibreMap, state: SpotLayerState, changed: { spots?: boolean; selected?: boolean; mode?: boolean; held?: boolean; ink?: boolean }) {
  const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (!source) return;
  if (changed.spots || changed.held) source.setData(collection(state));
  if (changed.selected) {
    (map.getSource(SELECTED_SOURCE) as GeoJSONSource).setData(selectedCollection(state));
    map.setFilter(SPOT_LAYER.dot, singleFilter(state) as never);
    map.setFilter(SPOT_LAYER.name, singleFilter(state) as never);
  }
  if (changed.mode) {
    map.setLayoutProperty(SPOT_LAYER.name, "visibility", state.spotsMode ? "visible" : "none");
    map.setLayoutProperty(SPOT_LAYER.selectedName, "visibility", state.callout ? "none" : "visible");
  }
  // A ground switch keeps the style (2026-12-28): the names take the new ink here.
  if (changed.ink) {
    map.setLayoutProperty(SPOT_LAYER.name, "icon-image", nameImageOf(state));
    map.setLayoutProperty(SPOT_LAYER.selectedName, "icon-image", nameImageOf(state));
  }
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

/** Spot names in or out, with the layer's short fade (a bloom or a flight). */
export function showSpotNames(map: MapLibreMap, shown: boolean) {
  if (map.getLayer(SPOT_LAYER.name)) map.setPaintProperty(SPOT_LAYER.name, "icon-opacity", shown ? 1 : 0);
}

/** Every spot inside a group. */
export async function clusterLeaves(map: MapLibreMap, clusterId: number): Promise<Array<{ spotId: string; lngLat: [number, number] }>> {
  const source = map.getSource(SOURCE) as GeoJSONSource | undefined;
  if (!source) return [];
  const leaves = await source.getClusterLeaves(clusterId, Infinity, 0);
  return leaves.flatMap((leaf) => {
    const mark = markOf(leaf);
    return mark?.kind === "spot" ? [{ spotId: mark.spotId, lngLat: mark.lngLat }] : [];
  });
}

/** Resolves once the spot tiles for the current view are ready (or after
 *  `timeout` ms, so a slow worker never stalls a bloom). */
export function whenSpotsReady(map: MapLibreMap, timeout = 500): Promise<void> {
  return new Promise((resolve) => {
    if (map.getSource(SOURCE) && map.isSourceLoaded(SOURCE)) { resolve(); return; }
    const timer = window.setTimeout(done, timeout);
    function onData(event: { sourceId?: string }) {
      if (event.sourceId === SOURCE && map.isSourceLoaded(SOURCE)) done();
    }
    function done() { window.clearTimeout(timer); map.off("sourcedata", onData); resolve(); }
    map.on("sourcedata", onData);
  });
}

/** Resolves once the map draws any of these spots itself again (or after
 *  `timeout` ms), so the bloom overlay is never removed before them. */
export function whenSpotsDrawn(map: MapLibreMap, spotIds: ReadonlySet<string>, timeout = 3000): Promise<void> {
  return new Promise((resolve) => {
    const drawn = () => map.getLayer(SPOT_LAYER.dot) !== undefined
      && map.queryRenderedFeatures({ layers: [SPOT_LAYER.dot, SPOT_LAYER.cluster] }).some((feature) => {
        const props = feature.properties ?? {};
        return props.cluster ? false : spotIds.has(String(props.spotId));
      });
    if (drawn()) { resolve(); return; }
    const timer = window.setTimeout(done, timeout);
    function onRender() { if (drawn()) done(); }
    function done() { window.clearTimeout(timer); map.off("render", onRender); resolve(); }
    map.on("render", onRender);
  });
}

export type HeldMark =
  | { kind: "spot"; spotKind: SpotKind; tone?: string; lngLat: [number, number] }
  | { kind: "cluster"; count: number; lngLat: [number, number] };

/** What the held spots will be at the current zoom — single dots and the
 *  groups that still hold — for the bloom overlay to open into. */
export function heldMarks(map: MapLibreMap): HeldMark[] {
  if (!map.getSource(SOURCE)) return [];
  const seen = new Set<string>();
  const marks: HeldMark[] = [];
  for (const feature of map.querySourceFeatures(SOURCE)) {
    if (feature.geometry.type !== "Point" || !Number(feature.properties?.held)) continue;
    const props = feature.properties ?? {};
    const lngLat = feature.geometry.coordinates as [number, number];
    const key = props.cluster ? `c${props.cluster_id}` : String(props.spotId);
    if (seen.has(key)) continue;
    seen.add(key);
    marks.push(props.cluster
      ? { kind: "cluster", count: Number(props.point_count), lngLat }
      : { kind: "spot", spotKind: (props.kind as SpotKind) ?? "plain", tone: typeof props.tone === "string" ? `#${props.tone}` : undefined, lngLat });
  }
  return marks;
}
