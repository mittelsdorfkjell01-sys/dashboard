import { LngLat } from "maplibre-gl";
import type { ExpressionSpecification, LayerSpecification, Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import type { Theme } from "../lib/theme";
import { floorDepthLayer, floorOverviewLayer, floorSeaLayer, floorSources, TILED_DEPTH_FROM, TILED_DEPTH_OPACITY } from "../lib/mapFloor";
import { DEPTH_LAYER_MAXZOOM, DEPTH_MAXZOOM, DEPTH_URL, GLYPHS_URL, IMAGERY_URL, RELIEF_URL, VECTOR_TILEJSON_URL as TILES_URL } from "../lib/mapTileSources";

/**
 * The ground of the public map.
 *
 * Dark mode: "Schiefer und Sand" (2026-11-28, "Tiefenkarte Mittelton,
 * Variante 1"): warm sand-grey land with a soft relief, a sea that deepens
 * from pale shallows to slate blue (real depth from the Mapzen terrain
 * tiles; relief from Mapterhorn since 2026-12-20). Light mode: "Papier" (2026-12-07, owner's pick from five drafts):
 * the mid tone sat as a dark block on the white page, so land goes
 * near-white and warm and the sea pale. From 2026-11-28 to 12-07 the mid tone
 * served both themes; before, one light and one dark ground (2026-11-20/21).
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

/** Schiefer und Sand (dark mode). */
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

/** Papier (light mode), land and water as on the spot map's `PAPER`. */
export const PAPER_GROUND = {
  land: "#F1EEE8",
  wood: "#D3DDC6",
  water: "#C6DCE8",
  coast: "#9DB8C8",
  road: "#FFFFFF",
  border: "#B3AB9E",
  satellite: "#2A3A44",
} as const;

/**
 * Close to a spot, N05 "Gelände 3D" (chosen 2026-12-22 from the round-5 spot
 * maps): the ground gains landcover, small roads, tracks and buildings, and
 * the view tilts over real terrain (`terrainFor`). The detail fades in over
 * one zoom step from `DETAIL_FROM`, so the overview stays as calm as before.
 */
export const DETAIL_FROM = 10.5;
const DETAIL = {
  light: { grass: "#E0E8CF", scrub: "#D6E0C5", farm: "#EAE7D3", sand: "#F0DFB0", wet: "#D3E3DD", rock: "#DDD8CC", urban: "#E4DED2", building: "#D6CEC1", buildingLine: "#C8BFB0", road: "#FFFFFF", roadCase: "#D3CBBE", track: "#B3A58C" },
  dark: { grass: "#B6B59E", scrub: "#B0AE98", farm: "#C2BBAC", sand: "#CFC3A0", wet: "#AEB8B2", rock: "#B5AFA3", urban: "#B3AB9C", building: "#A79F90", buildingLine: "#9A9283", road: "#D6D0C3", roadCase: "#A89F90", track: "#8F877A" },
} as const;
const fadeIn = (from: number, to = 1): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], from, 0, from + 1, to];

/** Terrain exaggeration of the tilted spot view (N05). */
export const TERRAIN_EXAGGERATION = 1.5;
/** The tilted spot view's terrain source: its own copy of the relief, so
 *  hillshade and terrain do not share one source. */
export const TERRAIN_SOURCE = "terrain";

const RELIEF = {
  dark: { shadow: "rgba(70,56,36,0.42)", highlight: "rgba(255,255,255,0.26)" },
  light: { shadow: "rgba(70,56,36,0.3)", highlight: "rgba(255,255,255,0.4)" },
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
 */
const SEA_DEPTH: ExpressionSpecification = ["interpolate", ["linear"], ["elevation"],
  -6000, "#3B5F7B", -2000, "#4A7391", -200, "#5F8AA6", -60, "#7EA6BE", -20, "rgba(163,194,211,0)"];
/** The same depth steps, lighter, for the Papier sea. */
const SEA_DEPTH_PAPER: ExpressionSpecification = ["interpolate", ["linear"], ["elevation"],
  -6000, "#7FA5BC", -2000, "#8FB4CC", -200, "#A2C2D6", -60, "#B4CFDF", -20, "rgba(198,220,232,0)"];
// In from the floor's overview at zoom 5, out again from 7 to 10 (lib/mapFloor.ts).
const SEA_DEPTH_OPACITY = TILED_DEPTH_OPACITY;

const NAMES = {
  map: { water: "#21425A", country: "#4F4940", town: "#2B2722", village: "#4F4940", halo: "rgba(0,0,0,0)", haloWidth: 0, coast: "rgba(43,39,34,0.3)" },
  paper: { water: "#2E5672", country: "#5E574D", town: "#3A352E", village: "#5E574D", halo: "rgba(0,0,0,0)", haloWidth: 0, coast: "rgba(58,53,46,0.3)" },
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

export function groundStyle(view: GroundView = { ground: "map", globe: false }, theme: Theme = "light"): StyleSpecification {
  const G = theme === "dark" ? GROUND : PAPER_GROUND;
  const relief = RELIEF[theme];
  const sources: StyleSpecification["sources"] = { base: { type: "vector", url: TILES_URL } };
  const layers: LayerSpecification[] = [];
  if (view.ground === "satellite") {
    sources.imagery = { type: "raster", tiles: [IMAGERY_URL], tileSize: 256, maxzoom: 18 };
    layers.push(
      { id: "land", type: "background", paint: { "background-color": G.satellite } },
      // "Luftbild klar": lifted shadows, a touch more contrast and colour.
      { id: "imagery", type: "raster", source: "imagery", paint: { "raster-brightness-min": 0.06, "raster-contrast": 0.12, "raster-saturation": 0.22 } },
      { id: "road", type: "line", source: "base", "source-layer": "transportation", minzoom: 8, filter: classIn("motorway", "trunk", "primary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#FFFFFF", "line-opacity": 0.5, "line-width": roadWidth(0.6, 6) } },
      { id: "boundary", type: "line", source: "base", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": "rgba(255,255,255,0.5)", "line-width": 0.8, "line-dasharray": [3, 2] } },
    );
  } else {
    // Relief from Mapterhorn (fast, 512 px; z11 = the old z12 of 256 px),
    // the depth tint from the Mapzen tiles, coarse and only out to zoom 10.
    sources.dem = { type: "raster-dem", tiles: [RELIEF_URL], tileSize: 512, encoding: "terrarium", maxzoom: 11 };
    sources.depth = { type: "raster-dem", tiles: [DEPTH_URL], tileSize: 256, encoding: "terrarium", maxzoom: DEPTH_MAXZOOM };
    // The floor (lib/mapFloor.ts, 2026-12-21): sea and deep water resident
    // from the start, under the tiles' exact water and depth.
    Object.assign(sources, floorSources(theme));
    const d = DETAIL[theme];
    const cover = (id: string, classes: string[], color: string, layer = "landcover"): LayerSpecification => ({
      id, type: "fill", source: "base", "source-layer": layer, minzoom: DETAIL_FROM, filter: classIn(...classes), paint: { "fill-color": color, "fill-opacity": fadeIn(DETAIL_FROM) },
    });
    const street = (id: string, classes: string[], color: string, width: ExpressionSpecification, extra: Record<string, unknown> = {}): LayerSpecification => ({
      id, type: "line", source: "base", "source-layer": "transportation", minzoom: DETAIL_FROM, filter: classIn(...classes), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": width, "line-opacity": fadeIn(DETAIL_FROM), ...extra },
    } as LayerSpecification);
    layers.push(
      { id: "land", type: "background", paint: { "background-color": G.land } },
      // Relief under the water fill, so it shapes the land only.
      { id: "relief", type: "hillshade", source: "dem", paint: { "hillshade-exaggeration": 0.55, "hillshade-shadow-color": relief.shadow, "hillshade-highlight-color": relief.highlight, "hillshade-accent-color": "rgba(0,0,0,0)" } },
      cover("farm", ["farmland"], d.farm),
      cover("grass", ["grass"], d.grass),
      cover("scrub", ["scrub"], d.scrub),
      cover("wet", ["wetland"], d.wet),
      cover("rock", ["rock", "bare_rock", "scree"], d.rock),
      cover("sand", ["sand", "beach"], d.sand),
      cover("urban", ["residential", "suburb", "neighbourhood", "commercial", "industrial", "retail"], d.urban, "landuse"),
      { id: "green", type: "fill", source: "base", "source-layer": "landcover", filter: classIn("wood", "forest"), paint: { "fill-color": G.wood, "fill-opacity": 0.6 } },
      floorSeaLayer(G.water),
      { id: "water", type: "fill", source: "base", "source-layer": "water", paint: { "fill-color": G.water } },
      floorDepthLayer(),
      floorOverviewLayer(),
      street("path", ["path"], d.track, ["interpolate", ["linear"], ["zoom"], 12, 0.6, 14, 1], { "line-dasharray": [1.5, 2] }),
      street("track", ["track"], d.track, ["interpolate", ["linear"], ["zoom"], 12, 0.7, 14, 1.1], { "line-dasharray": [3, 2] }),
      street("minor-case", ["minor", "service", "tertiary"], d.roadCase, roadWidth(1.2, 9)),
      street("minor", ["minor", "service", "tertiary"], d.road, roadWidth(0.6, 7)),
      { id: "building", type: "fill", source: "base", "source-layer": "building", minzoom: 12, paint: { "fill-color": d.building, "fill-outline-color": d.buildingLine, "fill-opacity": fadeIn(12) } },
      { id: "depth", type: "color-relief", source: "depth", minzoom: TILED_DEPTH_FROM, maxzoom: DEPTH_LAYER_MAXZOOM, paint: { "color-relief-color": theme === "dark" ? SEA_DEPTH : SEA_DEPTH_PAPER, "color-relief-opacity": SEA_DEPTH_OPACITY } },
      { id: "coast", type: "line", source: "base", "source-layer": "water", paint: { "line-color": G.coast, "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.4, 10, 1] } },
      { id: "road", type: "line", source: "base", "source-layer": "transportation", minzoom: 8, filter: classIn("motorway", "trunk", "primary", "secondary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": G.road, "line-width": roadWidth(0.6, 8) } },
      { id: "boundary", type: "line", source: "base", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": G.border, "line-width": 0.8, "line-dasharray": [3, 2] } },
    );
  }
  layers.push(...nameLayers(view, theme));
  // The relief once more, for the tilted spot view's terrain (N05).
  if (!view.globe) sources[TERRAIN_SOURCE] = { type: "raster-dem", tiles: [RELIEF_URL], tileSize: 512, encoding: "terrarium", maxzoom: 11 };
  const style: StyleSpecification = { version: 8, glyphs: GLYPHS_URL, sources, layers };
  if (view.globe) style.sky = { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0] };
  return projection(style, view);
}

/** The first layer above the weather: the custom layers go in before it. */
export const NAMES_FROM = "relief-over";

/** Relief, coastline and names, drawn above the field. Countries at low
 *  zoom, cities from 4.5, towns from 7, villages from 10 (canvas zoom) —
 *  sparse, because the spot marks also need room. */
function nameLayers(view: GroundView, theme: Theme): LayerSpecification[] {
  const n = view.ground === "satellite" ? NAMES.satellite : theme === "dark" ? NAMES.map : NAMES.paper;
  const halo = { "text-halo-color": n.halo, "text-halo-width": n.haloWidth };
  // The relief again ABOVE the colour field (2026-12-02), so the terrain
  // keeps its shape under a strong wind colour. Shadows only, highlights
  // barely, so the colour itself is not washed out. Wind map only
  // (showCoastline). On imagery there is no relief, but the layer still
  // marks where the names begin (`NAMES_FROM`), so it stays, hidden.
  const reliefOver: LayerSpecification = view.ground === "map"
    ? { id: NAMES_FROM, type: "hillshade", source: "dem", layout: { visibility: "none" }, paint: { "hillshade-exaggeration": 0.45, "hillshade-shadow-color": "rgba(40,32,20,0.38)", "hillshade-highlight-color": "rgba(255,255,255,0.1)", "hillshade-accent-color": "rgba(0,0,0,0)" } }
    : { id: NAMES_FROM, type: "background", layout: { visibility: "none" }, paint: { "background-color": "rgba(0,0,0,0)" } };
  return [
    reliefOver,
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
  if (map.getLayer(NAMES_FROM)?.type === "hillshade") map.setLayoutProperty(NAMES_FROM, "visibility", visible && relief ? "visible" : "none");
}

/** On the globe a place can sit behind the planet; marks and arrows skip it. */
export function isHidden(map: MapLibreMap, longitude: number, latitude: number): boolean {
  if (map.getProjection()?.type !== "globe") return false;
  // `transform` is public at runtime but not in the Map typings.
  const transform = (map as unknown as { transform?: { isLocationOccluded?: (at: LngLat) => boolean } }).transform;
  return transform?.isLocationOccluded?.(new LngLat(longitude, latitude)) ?? false;
}

/** How far the spot view tilts (N05 "Gelände 3D"). */
export const SPOT_PITCH = 55;

/** WebGL drawn by the CPU (SwiftShader, llvmpipe, …): no GPU to carry it. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i;
const softwareCanvases = new WeakMap<HTMLCanvasElement, boolean>();

/** Whether the map's WebGL runs without a GPU. Asked once per canvas: the
 *  context already exists, so `getContext` hands back that same one. */
export function isSoftwareRendered(map: MapLibreMap): boolean {
  const canvas = map.getCanvas();
  const known = softwareCanvases.get(canvas);
  if (known !== undefined) return known;
  let software = false;
  try {
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (gl) {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      software = SOFTWARE_RENDERER.test(`${gl.getParameter(gl.RENDERER)} ${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : ""}`);
    }
  } catch {
    software = false;
  }
  softwareCanvases.set(canvas, software);
  return software;
}

/** Tilted, the ground stands on real terrain; flat it carries none, so the
 *  overview costs nothing extra. The globe never tilts.
 *  Without a GPU the view still tilts, but flat: the terrain mesh made every
 *  frame about ten times slower there (a 400 ms zoom took 4.4 s in
 *  SwiftShader, single frames over a second; measured 2026-12-23), which
 *  froze the page for seconds on machines without hardware WebGL. */
export function syncTerrain(map: MapLibreMap, tilted = map.getPitch() > 1) {
  const want = tilted && map.getProjection()?.type !== "globe" && Boolean(map.getSource(TERRAIN_SOURCE)) && !isSoftwareRendered(map);
  const has = Boolean(map.getTerrain());
  if (want && !has) map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: TERRAIN_EXAGGERATION });
  else if (!want && has) map.setTerrain(null);
}
