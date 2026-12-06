import { LngLat } from "maplibre-gl";
import type { ExpressionSpecification, LayerSpecification, Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { FLOOR_DEPTH_CORNERS, FLOOR_DEPTH_URL, FLOOR_SEA_URL } from "./mapFloor";
import { DEM_URL, GLYPHS_URL, IMAGERY_URL, VECTOR_TILEJSON_URL as TILES_URL } from "../lib/mapTileSources";

/**
 * The ground of the public map.
 *
 * 2026-11-28 ("Tiefenkarte Mittelton, Variante 1 · Schiefer und Sand"): ONE
 * map that no longer follows the site theme. It sits in a mid tone, neither
 * paper-white nor night: warm sand-grey land with a soft relief, a sea that
 * deepens from pale shallows to slate blue (real depth from the Mapzen
 * terrain tiles). The chrome around it still follows the theme; the map does
 * not. Before: one light and one dark ground per mode (2026-11-20/21).
 *
 * Two grounds — "map" (the drawn one) and "satellite" (Esri imagery, cleared)
 * — and either can be shown flat or as a globe.
 *
 * Since stage 2 (2026-12-05) ONE style: the ground, then the weather layers
 * (custom layers, inserted before `NAMES_FROM`), then relief, coastline and
 * place names, then the spots. Before the names sat in a second, transparent
 * map above the field canvases. A hidden WATER MASK map stays for the wave
 * colour.
 */
export type MapGround = "map" | "satellite";
export interface GroundView { ground: MapGround; globe: boolean }

const FONT = ["Noto Sans Regular"];
const FONT_BOLD = ["Noto Sans Bold"];
const FONT_ITALIC = ["Noto Sans Italic"];
const NAME: ExpressionSpecification = ["coalesce", ["get", "name:de"], ["get", "name"]];

const classIn = (...classes: string[]): ExpressionSpecification => ["match", ["get", "class"], classes, true, false];
const roadWidth = (base: number, z16: number): ExpressionSpecification => ["interpolate", ["exponential", 1.6], ["zoom"], 9, base, 16, z16];

/** Schiefer und Sand. */
export const GROUND = {
  land: "#BDB6A8",
  wood: "#B3AE9C",
  water: "#A3C2D3",
  coast: "#7D96A6",
  road: "#D6D0C3",
  border: "#8F877A",
  /** Behind the imagery while it loads. */
  satellite: "#2A3A44",
} as const;

/**
 * Sea depth, a tint for the overview only (2026-12-03). Where the sea IS
 * comes from the OpenStreetMap water polygons alone (layer "water"), which
 * follow the real coast. The tint used to start at 0.5 m height and painted
 * everything below it blue — low land behind dikes (Probstei, Wadden coast,
 * Dutch polders) showed as sea, and the coarse depth raster drew blocky
 * false coastlines. Now it fades in from 20 m depth, far out, and fades away
 * between zoom 7 and 10, where its blocks (some hundred metres at the coast)
 * would become visible. Exception left: land below -20 m (Dead Sea, Death
 * Valley) still tints at overview zooms.
 *
 * Under it since 2026-12-06 its floor: the deep water baked into one image
 * (public-map/mapFloor.ts, scripts/build_map_floor.py — keep the colours in
 * step), there from the start. Where a depth tile has not arrived yet the
 * floor shows; the tile's opaque tint then covers it with the finer picture.
 */
const SEA_DEPTH: ExpressionSpecification = ["interpolate", ["linear"], ["elevation"],
  -6000, "#3B5F7B", -2000, "#4A7391", -200, "#5F8AA6", -60, "#7EA6BE", -20, "rgba(163,194,211,0)"];
const SEA_DEPTH_OPACITY: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 7, 1, 10, 0];

const NAMES = {
  map: { water: "#21425A", country: "#4F4940", town: "#2B2722", village: "#4F4940", halo: "rgba(0,0,0,0)", haloWidth: 0, coast: "rgba(43,39,34,0.3)" },
  // White names on imagery need their dark edge, as on the spot map's Luftbild.
  satellite: { water: "#FFFFFF", country: "#EEF2F5", town: "#FFFFFF", village: "#EEF2F5", halo: "rgba(14,17,20,0.6)", haloWidth: 1.4, coast: "rgba(255,255,255,0.45)" },
} as const;

function projection(style: StyleSpecification, view: GroundView): StyleSpecification {
  if (!view.globe) return style;
  return { ...style, projection: { type: "globe" } };
}

/** Water white on black: the mask that cuts the wave colour at the real coast. */
export function waterMaskStyle(view: GroundView = { ground: "map", globe: false }): StyleSpecification {
  return projection({
    version: 8,
    sources: { base: { type: "vector", url: TILES_URL } },
    layers: [
      { id: "land", type: "background", paint: { "background-color": "#000000" } },
      { id: "water", type: "fill", source: "base", "source-layer": "water", paint: { "fill-color": "#ffffff", "fill-antialias": true } },
    ],
  }, view);
}

export function groundStyle(view: GroundView = { ground: "map", globe: false }): StyleSpecification {
  const sources: StyleSpecification["sources"] = { base: { type: "vector", url: TILES_URL } };
  const layers: LayerSpecification[] = [];
  if (view.ground === "satellite") {
    sources.imagery = { type: "raster", tiles: [IMAGERY_URL], tileSize: 256, maxzoom: 18 };
    layers.push(
      { id: "land", type: "background", paint: { "background-color": GROUND.satellite } },
      // "Luftbild klar": lifted shadows, a touch more contrast and colour.
      { id: "imagery", type: "raster", source: "imagery", paint: { "raster-brightness-min": 0.06, "raster-contrast": 0.12, "raster-saturation": 0.22 } },
      { id: "road", type: "line", source: "base", "source-layer": "transportation", minzoom: 8, filter: classIn("motorway", "trunk", "primary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#FFFFFF", "line-opacity": 0.5, "line-width": roadWidth(0.6, 6) } },
      { id: "boundary", type: "line", source: "base", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": "rgba(255,255,255,0.5)", "line-width": 0.8, "line-dasharray": [3, 2] } },
    );
  } else {
    // Fine heights only where they are drawn: from `DEPTH_DETAIL_FROM` (a
    // 256 px tile sits one level deeper than the canvas zoom).
    sources.dem = { type: "raster-dem", tiles: [DEM_URL], tileSize: 256, encoding: "terrarium", minzoom: DEPTH_DETAIL_FROM, maxzoom: 12 };
    // Depth and relief of the overview read the same heights coarser
    // (2026-12-06): drawn at 512 px the tiles come one level higher — a
    // quarter as many. Zooming out from a spot used to ask for some 270 fine
    // height tiles.
    sources[DEM_OVERVIEW] = { type: "raster-dem", tiles: [DEM_URL], tileSize: 512, encoding: "terrarium", maxzoom: DETAIL_FROM };
    // The floor (2026-12-06): sea and depth, resident from the start.
    sources[FLOOR_SEA] = { type: "geojson", data: FLOOR_SEA_URL, maxzoom: 10, tolerance: 0.5 };
    sources[FLOOR_DEPTH] = { type: "image", url: FLOOR_DEPTH_URL, coordinates: FLOOR_DEPTH_CORNERS };
    layers.push(
      { id: "land", type: "background", paint: { "background-color": GROUND.land } },
      // Relief under the water fill, so it shapes the land only.
      ...detailSplit({ id: "relief", type: "hillshade", source: "dem", paint: { "hillshade-exaggeration": 0.55, "hillshade-shadow-color": "rgba(70,56,36,0.42)", "hillshade-highlight-color": "rgba(255,255,255,0.26)", "hillshade-accent-color": "rgba(0,0,0,0)" } }),
      { id: "green", type: "fill", source: "base", "source-layer": "landcover", filter: classIn("wood", "forest"), paint: { "fill-color": GROUND.wood, "fill-opacity": 0.6 } },
      // The resident sea under the tiles' exact water: where a tile has not
      // arrived yet, the sea is there all the same. Shrunk 2 km from every
      // coast, so it never shows on land; the tiles fill that strip.
      { id: "floor-sea", type: "fill", source: FLOOR_SEA, paint: { "fill-color": GROUND.water, "fill-antialias": false } },
      { id: "water", type: "fill", source: "base", "source-layer": "water", paint: { "fill-color": GROUND.water } },
      { id: "floor-depth", type: "raster", source: FLOOR_DEPTH, maxzoom: 10, paint: { "raster-opacity": SEA_DEPTH_OPACITY, "raster-fade-duration": 0, "raster-resampling": "linear" } },
      // The depth takes the fine heights a level earlier than the relief:
      // at full strength (zoom 7) the coarse ones drew blocky fjords. The
      // floor under it keeps that level from loading visibly.
      ...detailSplit({ id: "depth", type: "color-relief", source: "dem", maxzoom: 10, paint: { "color-relief-color": SEA_DEPTH, "color-relief-opacity": SEA_DEPTH_OPACITY } }, "depth-detail", DEPTH_DETAIL_FROM),
      { id: "coast", type: "line", source: "base", "source-layer": "water", paint: { "line-color": GROUND.coast, "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.4, 10, 1] } },
      { id: "road", type: "line", source: "base", "source-layer": "transportation", minzoom: 8, filter: classIn("motorway", "trunk", "primary", "secondary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": GROUND.road, "line-width": roadWidth(0.6, 8) } },
      { id: "boundary", type: "line", source: "base", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": GROUND.border, "line-width": 0.8, "line-dasharray": [3, 2] } },
    );
  }
  layers.push(...nameLayers(view));
  const style: StyleSpecification = { version: 8, glyphs: GLYPHS_URL, sources, layers };
  if (view.globe) style.sky = { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0] };
  return projection(style, view);
}

/** The first layer above the weather: the custom layers go in before it. */
export const NAMES_FROM = "relief-over";
/** Its fine-height twin from `DETAIL_FROM` on, right above it. */
const RELIEF_OVER_DETAIL = `${NAMES_FROM}-detail`;

/** The coarse height source of the overview, and the canvas zoom from which
 *  the fine one takes over. */
export const DEM_OVERVIEW = "dem-overview";
const FLOOR_SEA = "floor-sea";
const FLOOR_DEPTH = "floor-depth";
const DETAIL_FROM = 8;
const DEPTH_DETAIL_FROM = 7;

/** A height layer on the coarse heights up to `DETAIL_FROM`, on the fine
 *  ones from there (until its own maxzoom): the first keeps the layer's id,
 *  the second gets "-detail". */
function detailSplit(layer: LayerSpecification & { type: "hillshade" | "color-relief" }, detailId = `${layer.id}-detail`, from = DETAIL_FROM): LayerSpecification[] {
  return [
    { ...layer, source: DEM_OVERVIEW, maxzoom: from },
    { ...layer, id: detailId, minzoom: from },
  ];
}

/** Relief, coastline and names, drawn above the field. Countries at low
 *  zoom, cities from 4.5, towns from 7, villages from 10 (canvas zoom) —
 *  sparse, because the spot marks also need room. */
function nameLayers(view: GroundView): LayerSpecification[] {
  const n = NAMES[view.ground];
  const halo = { "text-halo-color": n.halo, "text-halo-width": n.haloWidth };
  // The relief again ABOVE the colour field (2026-12-02), so the terrain
  // keeps its shape under a strong wind colour. Shadows only, highlights
  // barely, so the colour itself is not washed out. Wind map only
  // (showCoastline). On imagery there is no relief, but the layer still
  // marks where the names begin (`NAMES_FROM`), so it stays, hidden.
  const reliefOver: LayerSpecification[] = view.ground === "map"
    ? detailSplit({ id: NAMES_FROM, type: "hillshade", source: "dem", layout: { visibility: "none" }, paint: { "hillshade-exaggeration": 0.45, "hillshade-shadow-color": "rgba(40,32,20,0.38)", "hillshade-highlight-color": "rgba(255,255,255,0.1)", "hillshade-accent-color": "rgba(0,0,0,0)" } }, RELIEF_OVER_DETAIL)
    : [{ id: NAMES_FROM, type: "background", layout: { visibility: "none" }, paint: { "background-color": "rgba(0,0,0,0)" } }];
  return [
    ...reliefOver,
    // The coastline ABOVE the colour field, so the land stays readable
    // under a full wind field (2026-11-20).
    { id: "coastline", type: "line", source: "base", "source-layer": "water", paint: { "line-color": n.coast, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.4, 10, 0.8] }, layout: { visibility: "none" } },
    // Names (2026-12-02, "die Texte sind noch nicht optimal"): a clearer
    // hierarchy — country < city < town < village — that grows with the
    // zoom, cities from far out and towns a step later. When two names
    // collide the more important one wins: MapLibre places the TOPMOST
    // layer first, so the layers run from least to most important (water,
    // village, town, city, country), and within a layer `symbol-sort-key`
    // puts the lower OpenMapTiles `rank` first. A capital is never pushed
    // out by a village. Still no halo on the drawn map (2026-11-21).
    {
      id: "water-name", type: "symbol", source: "base", "source-layer": "water_name", minzoom: 3,
      filter: ["any", [">=", ["zoom"], 6], classIn("ocean", "sea")],
      layout: { "text-field": NAME, "text-font": FONT_ITALIC, "text-size": ["interpolate", ["linear"], ["zoom"], 3, 11, 8, 13], "text-max-width": 8, "text-letter-spacing": 0.04, "text-padding": 6 },
      paint: { "text-color": n.water, ...halo },
    },
    {
      id: "village", type: "symbol", source: "base", "source-layer": "place", minzoom: 10,
      filter: classIn("village"),
      layout: { "text-field": NAME, "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 13, 13], "text-max-width": 8, "symbol-sort-key": ["coalesce", ["get", "rank"], 99], "text-padding": 4 },
      paint: { "text-color": n.village, ...halo },
    },
    {
      id: "town", type: "symbol", source: "base", "source-layer": "place", minzoom: 7,
      filter: classIn("town"),
      layout: { "text-field": NAME, "text-font": FONT_BOLD, "text-size": ["interpolate", ["linear"], ["zoom"], 7, 11, 12, 14], "text-max-width": 8, "symbol-sort-key": ["coalesce", ["get", "rank"], 99], "text-padding": 4 },
      paint: { "text-color": n.town, ...halo },
    },
    {
      id: "city", type: "symbol", source: "base", "source-layer": "place", minzoom: 4.5,
      filter: classIn("city"),
      layout: { "text-field": NAME, "text-font": FONT_BOLD, "text-size": ["interpolate", ["linear"], ["zoom"], 4.5, 11, 8, 14, 12, 16], "text-max-width": 8, "symbol-sort-key": ["coalesce", ["get", "rank"], 99], "text-padding": 4 },
      paint: { "text-color": n.town, ...halo },
    },
    {
      id: "country", type: "symbol", source: "base", "source-layer": "place", maxzoom: 6,
      filter: classIn("country"),
      layout: { "text-field": NAME, "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 2, 10, 5, 13], "text-transform": "uppercase", "text-letter-spacing": 0.12, "text-max-width": 7, "symbol-sort-key": ["coalesce", ["get", "rank"], 99], "text-padding": 6 },
      paint: { "text-color": n.country, ...halo },
    },
  ];
}

/** The coastline over the field is for the wind map only: on Spots the ground
 *  already shows the coast, on Waves the colour itself stops at it. Takes
 *  effect only once the style has loaded. */
export function showCoastline(map: MapLibreMap, visible: boolean, relief = false) {
  if (map.getLayer("coastline")) map.setLayoutProperty("coastline", "visibility", visible ? "visible" : "none");
  // The relief over the field only on the wind map: there the colour covers
  // the land. On waves the land stays clear, and a second relief over it
  // would double the ground's own shading.
  for (const id of [NAMES_FROM, RELIEF_OVER_DETAIL]) {
    if (map.getLayer(id)?.type === "hillshade") map.setLayoutProperty(id, "visibility", visible && relief ? "visible" : "none");
  }
}

/** On the globe a place can sit behind the planet; marks and arrows skip it. */
export function isHidden(map: MapLibreMap, longitude: number, latitude: number): boolean {
  if (map.getProjection()?.type !== "globe") return false;
  // `transform` is public at runtime but not in the Map typings.
  const transform = (map as unknown as { transform?: { isLocationOccluded?: (at: LngLat) => boolean } }).transform;
  return transform?.isLocationOccluded?.(new LngLat(longitude, latitude)) ?? false;
}
