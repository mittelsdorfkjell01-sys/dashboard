import type { GeoJSONSource, Map as MapLibreMap, VectorTileSource } from "maplibre-gl";
import type { BuildingField } from "./buildingFlow";
import { tilesCovering, type TileKey } from "./buildingTiles";
import type { BuildingsRequest, BuildingsResponse } from "./buildings.worker";

/**
 * 3D houses (user decision 2026-12-27, docs/buildings-3d.md): on /map and the
 * spot page, on the ground that tilts (Meeresboden; Gelände until 2026-12-28), from zoom 15.
 * Flat roofs; the height from OpenStreetMap where tagged, else from the
 * density rule (heightRule.ts). The same houses are the particles' obstacles.
 *
 * The source and layer are added by this controller, not by the style: a
 * style change (theme, ground) drops them, and they come back with the
 * houses already worked out, instead of the diff emptying a GeoJSON source.
 */

export const HOUSES_SOURCE = "houses-3d";
export const HOUSES_LAYER = "houses-3d";
export const HOUSES_MIN_ZOOM = 15;
/** The flat footprints of the style; the houses take their colour. */
const FLAT_LAYER = "building";  // /map; the spot page prefixes it per ground
const BASE_SOURCE = "base";
/** Towards the horizon of a tilted view the houses stop this far from the centre (metres). */
const MAX_REACH_M = 3000;
const EMPTY: BuildingsResponse["geojson"] = { type: "FeatureCollection", features: [] };

export interface Houses3D {
  /** Call after the ground or the theme changed. */
  refresh(): void;
  remove(): void;
}

export interface HousesOptions {
  /** Houses wanted now (a ground that tilts, not the globe). */
  wanted: () => boolean;
  /** The obstacles for the particles, or null. */
  onField?: (field: BuildingField | null) => void;
  /** How many houses are drawn now (0 when none). */
  onHouses?: (count: number) => void;
  /** Id of the style's flat building layer (colour) and of the layer the houses go under. */
  flatLayer?: () => string;
  beforeLayer?: () => string;
}

export function attachHouses(map: MapLibreMap, options: HousesOptions): Houses3D {
  const flatLayer = options.flatLayer ?? (() => FLAT_LAYER);
  const beforeLayer = options.beforeLayer ?? (() => "boundary");
  let worker: Worker | null = null;
  let id = 0;
  let shownKey = "";
  let data: BuildingsResponse["geojson"] = EMPTY;
  let removed = false;

  const ensureWorker = () => {
    if (worker) return worker;
    worker = new Worker(new URL("./buildings.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<BuildingsResponse>) => {
      if (event.data.id !== id || removed) return;
      data = event.data.geojson;
      push();
      options.onField?.(event.data.field);
      options.onHouses?.(data.features.length);
    };
    return worker;
  };

  const tileUrl = (): string | null => {
    const source = map.getSource(BASE_SOURCE) as VectorTileSource | undefined;
    return source?.tiles?.[0] ?? null;
  };

  const active = () => options.wanted() && map.getZoom() >= HOUSES_MIN_ZOOM - 0.5;

  /** What the source last got: a style change makes a new source, which gets the houses again. */
  let fed: { source: GeoJSONSource; data: BuildingsResponse["geojson"] } | null = null;

  /** Adds the source and layer when the style lacks them, and gives it the houses. */
  const push = () => {
    if (removed || !options.wanted()) return;
    try {
      let source = map.getSource(HOUSES_SOURCE) as GeoJSONSource | undefined;
      if (!source) {
        map.addSource(HOUSES_SOURCE, { type: "geojson", data, maxzoom: 16, tolerance: 0.2, buffer: 16 });
        source = map.getSource(HOUSES_SOURCE) as GeoJSONSource;
        fed = { source, data };
      } else if (fed?.source !== source || fed.data !== data) {
        source.setData(data);
        fed = { source, data };
      }
      const flat = flatLayer(), before = map.getLayer(beforeLayer()) ? beforeLayer() : undefined;
      const colour = map.getLayer(flat) ? (map.getPaintProperty(flat, "fill-color") as string | undefined) : undefined;
      if (!map.getLayer(HOUSES_LAYER)) {
        map.addLayer({
          id: HOUSES_LAYER, type: "fill-extrusion", source: HOUSES_SOURCE, minzoom: HOUSES_MIN_ZOOM,
          paint: {
            "fill-extrusion-color": colour ?? "#E9E7E3",
            "fill-extrusion-height": ["get", "h"],
            "fill-extrusion-base": ["get", "b"],
            "fill-extrusion-opacity": 1,
            "fill-extrusion-vertical-gradient": true,
          },
        }, before);
      } else {
        if (colour && map.getPaintProperty(HOUSES_LAYER, "fill-extrusion-color") !== colour) map.setPaintProperty(HOUSES_LAYER, "fill-extrusion-color", colour);
        // One style with every ground (spot page): the houses follow the chosen one.
        if (before) {
          const ids = map.getStyle().layers.map((layer) => layer.id);
          if (ids[ids.indexOf(HOUSES_LAYER) + 1] !== before) map.moveLayer(HOUSES_LAYER, before);
        }
      }
    } catch {
      // The style is between two states; the next styledata comes back here.
    }
  };

  /** A ground without houses (Karte, Satellit, globe): take them off. */
  const drop = () => {
    try {
      if (map.getLayer(HOUSES_LAYER)) map.removeLayer(HOUSES_LAYER);
      if (map.getSource(HOUSES_SOURCE)) map.removeSource(HOUSES_SOURCE);
    } catch { /* style in flux */ }
    fed = null;
    data = EMPTY;
    options.onHouses?.(0);
    if (shownKey) { shownKey = ""; options.onField?.(null); }
  };

  const update = () => {
    if (removed) return;
    if (!active()) {
      // Zoomed out: the layer hides itself (minzoom); the particles stop looking for houses.
      if (shownKey) { shownKey = ""; options.onField?.(null); }
      return;
    }
    const url = tileUrl();
    if (!url) return;
    const centre = map.getCenter();
    const bounds = map.getBounds();
    // Clamp a tilted view's far edge to MAX_REACH_M around the centre.
    const reachDeg = MAX_REACH_M / 111_320;
    const reachLng = reachDeg / Math.max(0.2, Math.cos((centre.lat * Math.PI) / 180));
    const west = Math.max(bounds.getWest(), centre.lng - reachLng), east = Math.min(bounds.getEast(), centre.lng + reachLng);
    const north = Math.min(bounds.getNorth(), centre.lat + reachDeg), south = Math.max(bounds.getSouth(), centre.lat - reachDeg);
    const mx = (lng: number) => (lng + 180) / 360;
    const my = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
    const shown: TileKey[] = tilesCovering(mx(west), my(north), mx(east), my(south));
    const counted: TileKey[] = tilesCovering(mx(west), my(north), mx(east), my(south), 1);
    const key = shown.map((t) => `${t.x}/${t.y}`).join(",");
    if (key === shownKey) return;
    shownKey = key;
    id += 1;
    const request: BuildingsRequest = { id, url, zoom: 14, shown, counted };
    ensureWorker().postMessage(request);
  };

  const onStyle = () => { if (options.wanted()) { push(); update(); } };
  const onSource = (event: { sourceId?: string; isSourceLoaded?: boolean }) => { if (event.sourceId === BASE_SOURCE && event.isSourceLoaded) update(); };
  map.on("moveend", update);
  map.on("styledata", onStyle);
  map.on("sourcedata", onSource);
  if (map.isStyleLoaded()) onStyle();

  return {
    refresh() {
      if (!options.wanted()) { drop(); return; }
      push();
      update();
    },
    remove() {
      removed = true;
      map.off("moveend", update);
      map.off("styledata", onStyle);
      map.off("sourcedata", onSource);
      worker?.terminate();
      worker = null;
    },
  };
}
