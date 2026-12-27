import type { ExpressionSpecification, LayerSpecification, SkySpecification, SourceSpecification } from "maplibre-gl";
import { CONTOUR_LAYER, CONTOUR_TILES } from "./contourProtocol";
import { floorDepthLayer, floorOverviewLayer, floorSeaLayer, floorSources, TILED_DEPTH_FROM, TILED_DEPTH_OPACITY } from "./mapFloor";
import { DEPTH_LAYER_MAXZOOM, DEPTH_LINES_MAXZOOM, DEPTH_MAXZOOM, DEPTH_URL, IMAGERY_URL, RELIEF_MAXZOOM, RELIEF_URL, SEAFLOOR_MAXZOOM, VECTOR_TILEJSON_URL } from "./mapTileSources";
import { DEPTH_LINES_LAYER, DEPTH_LINES_TILES, SEAFLOOR_FADE_TILES, SEAFLOOR_TILES, seafloorDataEdge } from "./seafloorProtocol";
import type { MapTheme } from "./mapTheme";

/**
 * The look of every public map (2026-12-25, owner's pick after seven rounds
 * of drafts on real tiles): an everyday map close to Google Maps — calm
 * land, green woods, a clear blue sea, yellow motorways — in three grounds:
 *
 * - **Gelände** (default): the map plus relief, contour lines with heights,
 *   peaks and the sea's depth in small blue steps;
 * - **Karte**: the same map, flat;
 * - **Satellit**: Esri imagery, the sea lifted a touch lighter.
 *
 * - **Meeresboden** (2026-12-26, "Ocean X-Ray"): the water almost gone
 *   (10 %), the seafloor in deep-sea colours with its relief, Europe only.
 *
 * Wassertiefen (`depths`) adds the depth in steps and labelled lines to any
 * ground; choosing Meeresboden turns it on, and it can be switched off there.
 *
 * Each flat or as a globe, each light or dark (`MapTheme`, light by default
 * even on the dark site). The dark map is deliberately light: mid blue sea,
 * muted grey-green land. No street names; names follow "C · Minimal Surf"
 * (few, small country names, cities late, villages only close in), so the
 * spot marks and the wind colours stay the loudest thing on the map.
 *
 * /map (public-map/mapStyle.ts) and the Spot-Info map
 * (components/locator/standardStyle.ts) build their styles from these parts.
 */
export type MapGround = "terrain" | "map" | "satellite" | "seafloor";
export interface MapView { ground: MapGround; globe: boolean; depths: boolean }
export const DEFAULT_VIEW: MapView = { ground: "terrain", globe: false, depths: false };

/** The view after choosing a ground: Meeresboden brings the depths along. */
export function withGround(view: MapView, ground: MapGround): MapView {
  return { ...view, ground, depths: ground === "seafloor" ? true : view.depths };
}

export const FONT = ["Noto Sans Regular"];
export const FONT_BOLD = ["Noto Sans Bold"];
export const FONT_ITALIC = ["Noto Sans Italic"];
export const NAME: ExpressionSpecification = ["coalesce", ["get", "name:de"], ["get", "name"]];

export const classIn = (...classes: string[]): ExpressionSpecification => ["match", ["get", "class"], classes, true, false];
const width = (z6: number, z16: number): ExpressionSpecification => ["interpolate", ["exponential", 1.6], ["zoom"], 6, z6, 16, z16];

interface Palette {
  land: string; urban: string; wood: string; grass: string; park: string; sand: string;
  water: string; waterName: string;
  motorway: string; motorwayCase: string; road: string; roadCase: string; minor: string; minorCase: string;
  rail: string; building: string; buildingEdge: string; border: string;
  town: string; village: string; halo: string;
}
interface TerrainPalette extends Palette {
  shadow: string; highlight: string; contour: string; contourName: string; peak: string;
}

const MAP: Record<MapTheme, Palette> = {
  light: {
    land: "#F6F4F1", urban: "#EFECE8", wood: "#CFE7CC", grass: "#DDEFD7", park: "#C6E5C4", sand: "#F5EBCF",
    water: "#9DD0F5", waterName: "#3F78AE",
    motorway: "#FAD46B", motorwayCase: "#E7B547", road: "#FFFFFF", roadCase: "#D6D8DB", minor: "#FFFFFF", minorCase: "#E2E3E5",
    rail: "#C7C9CC", building: "#E9E7E3", buildingEdge: "#DCD9D4", border: "#9AA0A6",
    town: "#3A3D41", village: "#5F6368", halo: "rgba(255,255,255,0.95)",
  },
  dark: {
    land: "#4A525D", urban: "#525A66", wood: "#41574A", grass: "#46544C", park: "#425A4C", sand: "#5C5A50",
    water: "#4D7BA5", waterName: "#E0EDFA",
    motorway: "#B29A62", motorwayCase: "#4A525D", road: "#6E7986", roadCase: "#4A525D", minor: "#606B78", minorCase: "#4A525D",
    rail: "#636D7A", building: "#58616D", buildingEdge: "#636C78", border: "#838C97",
    town: "#F0F3F6", village: "#C6CDD5", halo: "rgba(74,82,93,0.95)",
  },
};

const TERRAIN: Record<MapTheme, TerrainPalette> = {
  light: {
    land: "#EEF0E6", urban: "#E8E6DF", wood: "#C3DFB8", grass: "#D7E8C9", park: "#BFDDB5", sand: "#F1E6C6",
    water: "#9DD0F5", waterName: "#3F78AE",
    motorway: "#FAD46B", motorwayCase: "#E7B547", road: "#FFFFFF", roadCase: "#CFCFC8", minor: "#FFFFFF", minorCase: "#DADAD3",
    rail: "#BFC1BB", building: "#E2E0D9", buildingEdge: "#D4D2CA", border: "#9AA0A6",
    town: "#3A3D41", village: "#5F6368", halo: "rgba(255,255,255,0.92)",
    shadow: "rgba(70,72,60,0.42)", highlight: "rgba(255,255,255,0.35)", contour: "#BDB49E", contourName: "#8E846C", peak: "#5F5A4C",
  },
  dark: {
    land: "#4B544E", urban: "#535B56", wood: "#44594B", grass: "#48564C", park: "#455A4C", sand: "#5D5A4F",
    water: "#4D7BA5", waterName: "#E0EDFA",
    motorway: "#B29A62", motorwayCase: "#4B544E", road: "#707B74", roadCase: "#4B544E", minor: "#68716C", minorCase: "#4B544E",
    rail: "#656E68", building: "#59625C", buildingEdge: "#636C66", border: "#838C97",
    town: "#F0F3F6", village: "#C6CDD5", halo: "rgba(75,84,78,0.95)",
    shadow: "rgba(0,0,0,0.38)", highlight: "rgba(255,255,255,0.1)", contour: "#6D7569", contourName: "#C2C9BA", peak: "#D4D8CB",
  },
};

const SATELLITE = {
  ground: "#1E2A33",
  road: "rgba(255,255,255,0.55)",
  motorway: "rgba(250,212,107,0.85)",
  border: "rgba(255,255,255,0.6)",
  town: "#FFFFFF", village: "#ECEFF1", waterName: "#BFE0FF", halo: "rgba(0,0,0,0.75)",
} as const;

/** The ground colour under everything, e.g. behind a map while it loads. */
export function groundColor(ground: MapGround, theme: MapTheme): string {
  return ground === "satellite" ? SATELLITE.ground : ground === "map" ? MAP[theme].land : TERRAIN[theme].land;
}

/**
 * Sea depth, Gelände only, for the overview: fades in from 20 m depth (low
 * land behind dikes must never turn blue, 2026-12-03) and away between zoom
 * 7 and 10, where the coarse depth blocks would show. The same steps are
 * baked into the floor (scripts/build_map_floor.py), keep them in step.
 */
export const SEA_DEPTH: Record<MapTheme, ExpressionSpecification> = {
  light: ["interpolate", ["linear"], ["elevation"], -6000, "#5F9DD3", -2000, "#6EAADE", -200, "#7DB7E6", -60, "#8DC4EE", -20, "rgba(157,208,245,0)"],
  dark: ["interpolate", ["linear"], ["elevation"], -6000, "#3A6189", -2000, "#3E6991", -200, "#436F98", -60, "#48759F", -20, "rgba(77,123,165,0)"],
};

/** Relief, depth and contour sources by id. */
export const RELIEF_SOURCE = "relief";
const DEPTH_SOURCE = "depth";
const CONTOUR_SOURCE = "contours";
const BASE = "base";

export interface GroundParts { sources: Record<string, SourceSpecification>; layers: LayerSpecification[]; names: LayerSpecification[] }

/**
 * One ground: its sources, the layers under the weather (`layers`) and the
 * names over it (`names`). `theme` does not touch Satellit. The depth layers
 * are always there, shown when `depths` is on (`setDepths` flips them).
 */
export function groundParts(ground: MapGround, theme: MapTheme, depths = false): GroundParts {
  const parts = ground === "satellite" ? satelliteParts() : ground === "seafloor" ? seafloorParts(theme) : drawnParts(ground, theme);
  const extra = depthParts(ground, theme);
  const show = (layers: LayerSpecification[]) => layers.map((layer) => withDepthVisibility(layer, depths));
  // The depth colours sit on the water, the lines over them, both under
  // roads and borders; the labels with the names.
  const [colourAfter, linesAfter] = DEPTH_ANCHORS[ground];
  const layers: LayerSpecification[] = [];
  const pick = (from: LayerSpecification[], ids: string[]) => from.filter((layer) => ids.includes(layer.id));
  const colours = extra.layers.filter((layer) => layer.type === "color-relief");
  const lines = extra.layers.filter((layer) => layer.type !== "color-relief");
  for (const layer of parts.layers) {
    layers.push(layer);
    if (layer.id === colourAfter) layers.push(...colours);
    if (layer.id === linesAfter) layers.push(...lines);
  }
  if (pick(layers, extra.layers.map((layer) => layer.id)).length !== extra.layers.length) throw new Error(`depth anchors missing in ${ground}`);
  return { sources: { ...parts.sources, ...extra.sources }, layers: show(layers), names: show([...extra.names, ...parts.names]) };
}

/* --- depths and seafloor (2026-12-26, "Ocean X-Ray & Coastal Depth") ----- */

export const SEAFLOOR_SOURCE = "seafloor";
const FADE_SOURCE = "seafloor-fade";
const LINES_SOURCE = "depthlines";
/** Layer metadata: shown only with the depths on (true) or off (false). */
const DEPTHS_KEY = "swd:depths";
/** The layers after which the depth colours and the depth lines go. */
const DEPTH_ANCHORS: Record<MapGround, [string, string]> = {
  terrain: ["depth", "depth"], map: ["water", "water"], satellite: ["imagery", "imagery"], seafloor: ["water-under", "seafloor-relief"],
};

/** The steps between the depth bands (m), and the chart blues of each band. */
export const DEPTH_EDGES = [2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000];
const CHART: Record<MapTheme, string[]> = {
  light: ["#DDF3FB", "#C3E7F8", "#A6D9F3", "#89C8EC", "#6DB3DF", "#5499CD", "#4280B7", "#33679D", "#2B5A8C", "#244E7C", "#1E436C"],
  dark: ["#5E8FB8", "#5686B0", "#4E7CA7", "#46729D", "#3F6893", "#385E88", "#32547D", "#2C4B72", "#274367", "#223B5D", "#1D3353"],
};
/** "Tiefsee": the seafloor from turquoise shallows to the dark deep (depth in m, colour). */
export const TIEFSEE: [number, string][] = [
  [3500, "#06172C"], [1500, "#0A2746"], [600, "#0D3A62"], [200, "#115683"], [80, "#1774A0"],
  [30, "#2595B5"], [12, "#3FB3BE"], [5, "#6BCBC6"], [1.5, "#93D9CF"],
];
const SEAFLOOR_LOOK = {
  tint: "#0E4A6E", tintOpacity: 0.1,
  shadow: "rgba(2,14,30,0.55)", highlight: "rgba(255,255,255,0.16)",
  line: "rgba(255,255,255,0.6)", lineMinor: "rgba(255,255,255,0.32)", text: "#FFFFFF", halo: "rgba(6,34,58,0.7)",
};

const TRANSPARENT = "rgba(0,0,0,0)";
/** Below the shallowest edge the seafloor colour starts; at the coast (0 m) nothing, so no light rim. */
const DRY = -0.5;

/** Colour of the Tiefsee ramp at a depth, interpolated in sRGB. */
export function tiefseeAt(depth: number): string {
  const stops = TIEFSEE;
  if (depth >= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [d1, c1] = stops[i - 1], [d0, c0] = stops[i];
    if (depth >= d0) {
      const t = (depth - d0) / (d1 - d0);
      const a = hex(c0), b = hex(c1);
      return `#${a.map((v, k) => Math.round(v + (b[k] - v) * t).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return stops[stops.length - 1][1];
}
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

/**
 * Stepped colours over the elevation: band i between DEPTH_EDGES[i-1] and
 * DEPTH_EDGES[i] in `colours[i]`, land and the coast line itself clear.
 * Built from near-twin stops, since color-relief only interpolates.
 */
export function stepsExpression(colours: string[]): ExpressionSpecification {
  const edges = [...DEPTH_EDGES].reverse();
  const out: (string | number)[] = [-11000, colours[colours.length - 1]];
  edges.forEach((edge, k) => {
    const deeper = colours[edges.length - k], shallower = colours[edges.length - k - 1];
    out.push(-edge - 0.05, deeper, -edge, shallower);
  });
  out.push(DRY - 0.05, colours[0], DRY, TRANSPARENT);
  return ["interpolate", ["linear"], ["elevation"], ...out] as unknown as ExpressionSpecification;
}

/** The Tiefsee colours as steps: each band in the colour of its middle (geometric mean) depth. */
export function tiefseeSteps(): string[] {
  const bounds = [0.5, ...DEPTH_EDGES, 6000];
  return bounds.slice(1).map((deep, i) => tiefseeAt(Math.sqrt(deep * Math.max(bounds[i], 1))));
}

function tiefseeSmooth(): ExpressionSpecification {
  const out: (string | number)[] = [-11000, TIEFSEE[0][1]];
  for (const [depth, colour] of TIEFSEE) out.push(-depth, colour);
  out.push(DRY, TRANSPARENT);
  return ["interpolate", ["linear"], ["elevation"], ...out] as unknown as ExpressionSpecification;
}

const seafloorSource = (): SourceSpecification => ({ type: "raster-dem", tiles: [SEAFLOOR_TILES], tileSize: 512, encoding: "terrarium", maxzoom: SEAFLOOR_MAXZOOM });
const linesSource = (): SourceSpecification => ({ type: "vector", tiles: [DEPTH_LINES_TILES], maxzoom: DEPTH_LINES_MAXZOOM });

const depthLayer = <T extends LayerSpecification>(layer: T, shownWithDepths: boolean): T => ({ ...layer, metadata: { ...(layer.metadata as object | undefined), [DEPTHS_KEY]: shownWithDepths } });

/** Whether a layer belongs to the depths: true = shown with them on, false = with them off. */
export function depthsRole(layer: { metadata?: unknown }): boolean | undefined {
  const value = (layer.metadata as Record<string, unknown> | undefined)?.[DEPTHS_KEY];
  return typeof value === "boolean" ? value : undefined;
}

function withDepthVisibility(layer: LayerSpecification, depths: boolean): LayerSpecification {
  const role = depthsRole(layer);
  if (role === undefined) return layer;
  return { ...layer, layout: { ...(layer.layout ?? {}), visibility: role === depths ? "visible" : "none" } } as LayerSpecification;
}

/** Shows or hides the depth layers of a loaded style, without a new style. `owns` limits it to some layers. */
export function setDepths(
  target: { getStyle(): { layers?: { id: string; metadata?: unknown }[] } | undefined; setLayoutProperty(id: string, name: string, value: unknown): unknown },
  depths: boolean, owns: (id: string) => boolean = () => true,
) {
  for (const layer of target.getStyle()?.layers ?? []) {
    const role = depthsRole(layer);
    if (role === undefined || !owns(layer.id)) continue;
    target.setLayoutProperty(layer.id, "visibility", role === depths ? "visible" : "none");
  }
}

/** Where depth labels may sit: the data's area, 1° in from its edge. */
function labelArea(): GeoJSON.Polygon {
  const [w, s, e, n] = seafloorDataEdge();
  const lat = 1, lon = 1 / Math.cos((((s + n) / 2) * Math.PI) / 180);
  return { type: "Polygon", coordinates: [[[w + lon, s + lat], [e - lon, s + lat], [e - lon, n - lat], [w + lon, n - lat], [w + lon, s + lat]]] };
}

/** The depth layers each ground adds: steps on the water, lines and their labels. */
function depthParts(ground: MapGround, theme: MapTheme): GroundParts {
  const seafloor = ground === "seafloor";
  const satellite = ground === "satellite";
  const lineColour = seafloor ? SEAFLOOR_LOOK.line : satellite ? "rgba(255,255,255,0.55)" : theme === "dark" ? "rgba(224,237,250,0.55)" : "rgba(40,82,128,0.5)";
  const minorColour = seafloor ? SEAFLOOR_LOOK.lineMinor : satellite ? "rgba(255,255,255,0.3)" : theme === "dark" ? "rgba(224,237,250,0.3)" : "rgba(40,82,128,0.28)";
  const text = seafloor || satellite ? SEAFLOOR_LOOK.text : theme === "dark" ? "#E0EDFA" : "#2F5E8E";
  const halo = seafloor || satellite ? SEAFLOOR_LOOK.halo : theme === "dark" ? "rgba(46,74,104,0.85)" : "rgba(255,255,255,0.85)";
  const layers: LayerSpecification[] = [];
  if (seafloor) {
    // In the seafloor the steps are its own colours; with the depths off it is smooth.
    layers.push(
      depthLayer({ id: "seafloor-steps", type: "color-relief", source: SEAFLOOR_SOURCE, paint: { "color-relief-color": stepsExpression(tiefseeSteps()) } }, true),
      depthLayer({ id: "seafloor-smooth", type: "color-relief", source: SEAFLOOR_SOURCE, paint: { "color-relief-color": tiefseeSmooth() } }, false),
    );
  } else {
    layers.push(depthLayer({ id: "depth-steps", type: "color-relief", source: SEAFLOOR_SOURCE, paint: { "color-relief-color": stepsExpression(CHART[theme]), "color-relief-opacity": satellite ? 0.72 : 0.92 } }, true));
  }
  layers.push(depthLayer({
    id: "depth-line", type: "line", source: LINES_SOURCE, "source-layer": DEPTH_LINES_LAYER,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ["case", ["get", "major"], lineColour, minorColour],
      "line-width": ["interpolate", ["linear"], ["zoom"], 6, ["case", ["get", "major"], 0.6, 0.35], 12, ["case", ["get", "major"], 1.1, 0.6]],
    },
  }, true));
  const names: LayerSpecification[] = [depthLayer({
    id: "depth-name", type: "symbol", source: LINES_SOURCE, "source-layer": DEPTH_LINES_LAYER,
    // Not near the data's edge: there the drop to 0 m draws a line of every depth, faded away but not its labels.
    filter: ["all", ["any", ["get", "major"], [">=", ["zoom"], 11]], ["within", labelArea()]],
    layout: { "symbol-placement": "line", "symbol-spacing": 320, "text-field": ["concat", ["to-string", ["get", "d"]], " m"], "text-font": FONT, "text-size": 10, "text-max-angle": 30 },
    paint: { "text-color": text, "text-halo-color": halo, "text-halo-width": 1.1 },
  }, true)];
  return { sources: { [SEAFLOOR_SOURCE]: seafloorSource(), [LINES_SOURCE]: linesSource() }, layers, names };
}

/**
 * Meeresboden: the Gelände land, the sea floor in Tiefsee colours with its
 * relief (exaggerated 2× when tilted, mapStyle.ts), the water 10 % over it.
 * Where the build has no depths (outside Europe, gaps) the floor is 0 m and
 * clear, so the ordinary water colour under it shows.
 */
function seafloorParts(theme: MapTheme): GroundParts {
  const p = TERRAIN[theme];
  const s = SEAFLOOR_LOOK;
  const sources: Record<string, SourceSpecification> = { [BASE]: { type: "vector", url: VECTOR_TILEJSON_URL }, ...floorSources(theme) };
  const layers: LayerSpecification[] = [
    { id: "land", type: "background", paint: { "background-color": p.land } },
    { id: "urban", type: "fill", source: BASE, "source-layer": "landuse", filter: classIn("residential", "suburb", "neighbourhood", "commercial", "industrial", "retail"), paint: { "fill-color": p.urban } },
    { id: "grass", type: "fill", source: BASE, "source-layer": "landcover", filter: classIn("grass", "farmland", "wetland", "meadow", "scrub"), paint: { "fill-color": p.grass, "fill-opacity": 0.7 } },
    { id: "wood", type: "fill", source: BASE, "source-layer": "landcover", filter: classIn("wood", "forest"), paint: { "fill-color": p.wood } },
    { id: "sand", type: "fill", source: BASE, "source-layer": "landcover", filter: classIn("sand", "beach"), paint: { "fill-color": p.sand } },
    { id: "park", type: "fill", source: BASE, "source-layer": "park", paint: { "fill-color": p.park, "fill-opacity": 0.8 } },
    // Where there is no seafloor, ordinary water; the floor's colours cover it elsewhere.
    floorSeaLayer(p.water),
    { id: "water-under", type: "fill", source: BASE, "source-layer": "water", paint: { "fill-color": p.water } },
    // The floor's colours come here (depthParts), then its relief, the water's 10 % and the lines.
    { id: "seafloor-relief", type: "hillshade", source: SEAFLOOR_SOURCE, paint: { "hillshade-exaggeration": 0.75, "hillshade-shadow-color": s.shadow, "hillshade-highlight-color": s.highlight, "hillshade-accent-color": TRANSPARENT } },
    // The edge of the data fades into the ordinary water (seafloorProtocol.ts), under the 10 % tint like the water beyond.
    { id: "seafloor-fade", type: "raster", source: FADE_SOURCE, paint: { "raster-fade-duration": 0, "raster-resampling": "linear" } },
    { id: "water-tint", type: "fill", source: BASE, "source-layer": "water", paint: { "fill-color": s.tint, "fill-opacity": s.tintOpacity } },
    { id: "rail", type: "line", source: BASE, "source-layer": "transportation", minzoom: 10, filter: classIn("rail"), paint: { "line-color": p.rail, "line-width": 1, "line-dasharray": [3, 2] } },
    ...roads(p),
    { id: "building", type: "fill", source: BASE, "source-layer": "building", minzoom: 13, paint: { "fill-color": p.building, "fill-outline-color": p.buildingEdge } },
    { id: "boundary", type: "line", source: BASE, "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": p.border, "line-width": 0.9, "line-dasharray": [3, 2] } },
  ];
  const halo = { "text-halo-color": p.halo, "text-halo-width": 1.3 };
  const fade: SourceSpecification = { type: "raster", tiles: [`${SEAFLOOR_FADE_TILES}?c=${p.water.slice(1)}`], tileSize: 512, maxzoom: SEAFLOOR_MAXZOOM };
  return { sources: { ...sources, [SEAFLOOR_SOURCE]: seafloorSource(), [FADE_SOURCE]: fade }, layers, names: placeNames({ town: p.town, village: p.village, water: "#E8F4FA", halo }) };
}

function drawnParts(ground: "terrain" | "map", theme: MapTheme): GroundParts {
  const terrain = ground === "terrain";
  const p: Palette = terrain ? TERRAIN[theme] : MAP[theme];
  const t = TERRAIN[theme];
  const sources: Record<string, SourceSpecification> = {
    [BASE]: { type: "vector", url: VECTOR_TILEJSON_URL },
    // The floor (lib/mapFloor.ts): sea and deep water resident from the start.
    ...floorSources(theme),
  };
  const layers: LayerSpecification[] = [
    { id: "land", type: "background", paint: { "background-color": p.land } },
    { id: "urban", type: "fill", source: BASE, "source-layer": "landuse", filter: classIn("residential", "suburb", "neighbourhood", "commercial", "industrial", "retail"), paint: { "fill-color": p.urban } },
    { id: "grass", type: "fill", source: BASE, "source-layer": "landcover", filter: classIn("grass", "farmland", "wetland", "meadow", "scrub"), paint: { "fill-color": p.grass, "fill-opacity": 0.7 } },
    { id: "wood", type: "fill", source: BASE, "source-layer": "landcover", filter: classIn("wood", "forest"), paint: { "fill-color": p.wood } },
    { id: "sand", type: "fill", source: BASE, "source-layer": "landcover", filter: classIn("sand", "beach"), paint: { "fill-color": p.sand } },
    { id: "park", type: "fill", source: BASE, "source-layer": "park", paint: { "fill-color": p.park, "fill-opacity": 0.8 } },
  ];
  if (terrain) {
    sources[RELIEF_SOURCE] = { type: "raster-dem", tiles: [RELIEF_URL], tileSize: 512, encoding: "terrarium", maxzoom: RELIEF_MAXZOOM };
    sources[CONTOUR_SOURCE] = { type: "vector", tiles: [CONTOUR_TILES], maxzoom: 15 };
    sources[DEPTH_SOURCE] = { type: "raster-dem", tiles: [DEPTH_URL], tileSize: 256, encoding: "terrarium", maxzoom: DEPTH_MAXZOOM };
    layers.push(
      // Relief under the water, so it shapes the land only.
      { id: "relief", type: "hillshade", source: RELIEF_SOURCE, paint: { "hillshade-exaggeration": 0.6, "hillshade-shadow-color": t.shadow, "hillshade-highlight-color": t.highlight, "hillshade-accent-color": "rgba(0,0,0,0)" } },
      { id: "contour", type: "line", source: CONTOUR_SOURCE, "source-layer": CONTOUR_LAYER, minzoom: 9, filter: [">", ["get", "ele"], 0], paint: { "line-color": t.contour, "line-width": ["match", ["get", "level"], 1, 0.8, 0.45] } },
    );
  }
  layers.push(
    floorSeaLayer(p.water),
    { id: "water", type: "fill", source: BASE, "source-layer": "water", paint: { "fill-color": p.water } },
  );
  if (terrain) {
    layers.push(
      floorDepthLayer(),
      floorOverviewLayer(),
      { id: "depth", type: "color-relief", source: DEPTH_SOURCE, minzoom: TILED_DEPTH_FROM, maxzoom: DEPTH_LAYER_MAXZOOM, paint: { "color-relief-color": SEA_DEPTH[theme], "color-relief-opacity": TILED_DEPTH_OPACITY } },
    );
  }
  layers.push(
    { id: "rail", type: "line", source: BASE, "source-layer": "transportation", minzoom: 10, filter: classIn("rail"), paint: { "line-color": p.rail, "line-width": 1, "line-dasharray": [3, 2] } },
    ...roads(p),
    { id: "building", type: "fill", source: BASE, "source-layer": "building", minzoom: 13, paint: { "fill-color": p.building, "fill-outline-color": p.buildingEdge } },
    { id: "boundary", type: "line", source: BASE, "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": p.border, "line-width": 0.9, "line-dasharray": [3, 2] } },
  );
  const names: LayerSpecification[] = [];
  const halo = { "text-halo-color": p.halo, "text-halo-width": 1.3 };
  if (terrain) {
    names.push(
      { id: "contour-name", type: "symbol", source: CONTOUR_SOURCE, "source-layer": CONTOUR_LAYER, minzoom: 11, filter: ["all", [">", ["get", "ele"], 0], ["==", ["get", "level"], 1]], layout: { "symbol-placement": "line", "text-field": ["concat", ["to-string", ["get", "ele"]], " m"], "text-font": FONT, "text-size": 9.5 }, paint: { "text-color": t.contourName, "text-halo-color": p.halo, "text-halo-width": 1 } },
      { id: "peak", type: "symbol", source: BASE, "source-layer": "mountain_peak", minzoom: 10.5, filter: ["has", "ele"], layout: { "text-field": ["concat", "▲ ", ["coalesce", ["get", "name:de"], ["get", "name"], ""], "\n", ["to-string", ["get", "ele"]], " m"], "text-font": FONT, "text-size": 10.5, "text-max-width": 9 }, paint: { "text-color": t.peak, ...halo } },
    );
  }
  names.push(...placeNames({ town: p.town, village: p.village, water: p.waterName, halo }));
  return { sources, layers, names };
}

/** Roads without names, sparse far out (C): motorways from zoom 7, main
 *  roads from 8, secondary from 10, small roads from 12. */
function roads(p: Palette): LayerSpecification[] {
  const classes: [string, ExpressionSpecification, string, string, number, number, number][] = [
    ["road-minor", classIn("minor", "service", "tertiary"), p.minor, p.minorCase, 0.4, 8, 12],
    ["road-secondary", classIn("secondary"), p.road, p.roadCase, 0.7, 10, 10],
    ["road-primary", classIn("primary", "trunk"), p.road, p.roadCase, 1, 13, 8],
    ["road-motorway", classIn("motorway"), p.motorway, p.motorwayCase, 0.9, 15, 7],
  ];
  const line = (id: string, filter: ExpressionSpecification, color: string, w: ExpressionSpecification, minzoom: number): LayerSpecification => ({
    id, type: "line", source: BASE, "source-layer": "transportation", minzoom, filter, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": color, "line-width": w },
  });
  return [
    ...classes.map(([id, filter, , casing, z6, z16, minzoom]) => line(`${id}-case`, filter, casing, width(z6 * 1.9, z16 * 1.3), minzoom)),
    ...classes.map(([id, filter, color, , z6, z16, minzoom]) => line(id, filter, color, width(z6, z16), minzoom)),
  ];
}

function satelliteParts(): GroundParts {
  const s = SATELLITE;
  const halo = { "text-halo-color": s.halo, "text-halo-width": 1.4 };
  return {
    sources: {
      [BASE]: { type: "vector", url: VECTOR_TILEJSON_URL },
      // Through `imagery://` (lib/imageryProtocol): where Esri has no image
      // at a zoom, the coarser one fills in instead of a grey tile.
      imagery: { type: "raster", tiles: [IMAGERY_URL], tileSize: 256, maxzoom: 19 },
    },
    layers: [
      { id: "land", type: "background", paint: { "background-color": s.ground } },
      { id: "imagery", type: "raster", source: "imagery", paint: { "raster-brightness-min": 0.04, "raster-contrast": 0.08, "raster-saturation": 0.1 } },
      { id: "road", type: "line", source: BASE, "source-layer": "transportation", minzoom: 10, filter: classIn("trunk", "primary", "secondary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": s.road, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 9, 0.5, 17, 5] } },
      { id: "road-minor", type: "line", source: BASE, "source-layer": "transportation", minzoom: 12, filter: classIn("tertiary", "minor"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": s.road, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 0.5, 17, 4] } },
      { id: "road-motorway", type: "line", source: BASE, "source-layer": "transportation", minzoom: 7, filter: classIn("motorway"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": s.motorway, "line-width": width(0.8, 7) } },
      { id: "boundary", type: "line", source: BASE, "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]], paint: { "line-color": s.border, "line-width": 0.9, "line-dasharray": [3, 2] } },
    ],
    names: placeNames({ town: s.town, village: s.village, water: s.waterName, halo }),
  };
}

const RANK: ExpressionSpecification = ["coalesce", ["get", "rank"], 99];

/**
 * Names, "C · Minimal Surf" (2026-12-25, chosen from four rule sets after a
 * look at Google Maps and Apple Maps): countries first like Google, but few
 * and small; cities late; nothing on the roads.
 *
 * - oceans and big seas up to zoom 5, bays, straits and lakes from 11;
 * - countries up to zoom 6: on the globe (below 3) only the largest (rank 1),
 *   then rank 2, from 4 rank 4, grey, regular, with wide spacing;
 * - cities from zoom 5: capitals and rank 1–2, rank 4 from 6, rank 6 from
 *   7.5, all from 9;
 * - towns from 10, villages and hamlets from 13.
 *
 * MapLibre places the TOPMOST layer first, so the layers run from least to
 * most important; within one, `symbol-sort-key` puts the lower rank first.
 * The spot marks sit above all names and keep their room (spotLayers.ts).
 */
export function placeNames(c: { town: string; village: string; water: string; halo: Record<string, string | number> }): LayerSpecification[] {
  const layout = (font: string[], size: ExpressionSpecification | number, padding = 8) => ({
    "text-field": NAME, "text-font": font, "text-size": size, "text-max-width": 7, "text-padding": padding, "symbol-sort-key": RANK,
    "text-variable-anchor": ["center", "top", "bottom", "right", "left"], "text-radial-offset": 0.4,
  });
  return [
    {
      id: "water-name", type: "symbol", source: BASE, "source-layer": "water_name", maxzoom: 5,
      filter: classIn("ocean", "sea"),
      layout: { "text-field": NAME, "text-font": FONT_ITALIC, "text-size": ["interpolate", ["linear"], ["zoom"], 1, 11, 5, 12.5], "text-letter-spacing": 0.06, "text-max-width": 8 },
      paint: { "text-color": c.water, ...c.halo },
    },
    {
      id: "water-name-local", type: "symbol", source: BASE, "source-layer": "water_name", minzoom: 11,
      filter: ["!", classIn("ocean", "sea")],
      layout: { "text-field": NAME, "text-font": FONT_ITALIC, "text-size": 12, "text-letter-spacing": 0.04, "text-max-width": 8 },
      paint: { "text-color": c.water, ...c.halo },
    },
    {
      id: "village", type: "symbol", source: BASE, "source-layer": "place", minzoom: 13,
      filter: classIn("village", "hamlet"),
      layout: layout(FONT, 11.5),
      paint: { "text-color": c.village, ...c.halo },
    },
    {
      id: "town", type: "symbol", source: BASE, "source-layer": "place", minzoom: 10,
      filter: classIn("town"),
      layout: layout(FONT, 12),
      paint: { "text-color": c.town, ...c.halo },
    },
    {
      id: "city", type: "symbol", source: BASE, "source-layer": "place", minzoom: 5,
      filter: ["all", classIn("city"), ["any", ["==", ["get", "capital"], 2], ["<=", RANK, ["step", ["zoom"], 2, 6, 4, 7.5, 6, 9, 99]]]],
      layout: layout(FONT_BOLD, ["interpolate", ["linear"], ["zoom"], 5, 11.5, 9, 13, 12, 15]),
      paint: { "text-color": c.town, ...c.halo },
    },
    {
      id: "country", type: "symbol", source: BASE, "source-layer": "place", maxzoom: 6,
      filter: ["all", classIn("country"), ["<=", RANK, ["step", ["zoom"], 1, 3, 2, 4, 4]]],
      layout: layout(FONT, ["interpolate", ["linear"], ["zoom"], 2, 11, 5, 13], 30),
      paint: { "text-color": c.village, ...c.halo },
    },
  ] as LayerSpecification[];
}

/** The globe's space and rim: dark around the dark map and the imagery,
 *  pale around the light map. */
export function globeSky(ground: MapGround, theme: MapTheme): SkySpecification {
  const blend: SkySpecification["atmosphere-blend"] = ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0];
  return theme === "dark" || ground === "satellite"
    ? { "sky-color": "#0B0F14", "horizon-color": "#1B2A3A", "atmosphere-blend": blend }
    : { "sky-color": "#E8EDF2", "horizon-color": "#FFFFFF", "atmosphere-blend": blend };
}
