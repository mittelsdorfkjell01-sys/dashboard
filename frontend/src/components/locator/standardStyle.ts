import type { ExpressionSpecification, LayerSpecification, SkySpecification, StyleSpecification } from "maplibre-gl";
import type { Theme } from "../../lib/theme";
import { floorDepthLayer, floorOverviewLayer, floorSeaLayer, floorSources, TILED_DEPTH_FROM, TILED_DEPTH_OPACITY } from "../../lib/mapFloor";
import { DEPTH_LAYER_MAXZOOM, DEPTH_MAXZOOM, DEPTH_URL, GLYPHS_URL, IMAGERY_URL, RELIEF_MAXZOOM, RELIEF_URL, VECTOR_TILEJSON_URL as TILES_URL } from "../../lib/mapTileSources";

/**
 * The spot map's ground, the same look as /map. Dark mode keeps "Schiefer
 * und Sand" (2026-11-28): sand-grey land with a soft relief, a sea that
 * deepens from pale shallows to slate blue (relief from Mapterhorn, depths
 * from the Mapzen terrain tiles — lib/mapTileSources), muted
 * streets and dark names. Light mode has its own "Papier" ground since
 * 2026-12-07 (owner's pick from five drafts): the mid tone sat as a dark
 * block on the white page, so land goes near-white and warm, streets white
 * and the sea pale.
 *
 * Before: an Apple-like light map (2026-11-17) that turned dark and subdued
 * in dark mode (2026-11-22), with four layers Karte/Gelände/Luftbild/Globus
 * (2026-11-27). Relief is now part of Karte, so the layers are Karte or
 * Luftbild, each flat or as a globe — as on /map.
 *
 * Vector tiles from OpenFreeMap (OpenMapTiles schema) — free, keyless and
 * without request limits; glyphs come from the same host. Basemap POIs are
 * not drawn: the map's own pins (OpenStreetMap via Overpass) are the only
 * places on it.
 */

const FONT = ["Noto Sans Regular"];
const FONT_BOLD = ["Noto Sans Bold"];
const FONT_ITALIC = ["Noto Sans Italic"];

const NAME: ExpressionSpecification = ["coalesce", ["get", "name:de"], ["get", "name"]];

/** Schiefer und Sand at street level (dark mode); land, water and coast as on
 *  /map (public-map/mapStyle.ts `GROUND`). */
const MID = {
  land: "#BDB6A8",
  urban: "#B6AFA1",
  park: "#AFB19C",
  wood: "#A9AC95",
  sand: "#CBC3AE",
  water: "#A3C2D3",
  waterLine: "#7D96A6",
  building: "#ADA699",
  buildingEdge: "#9F988B",
  roadCase: "#A69F91",
  road: "#D9D3C6",
  highway: "#E3CC8F",
  highwayCase: "#B8A06A",
  rail: "#9C958A",
  path: "#A39C8F",
  label: "#2B2722",
  labelSoft: "#4F4940",
  waterLabel: "#21425A",
  halo: "rgba(214,208,195,0.85)",
  relief: { shadow: "rgba(70,56,36,0.42)", highlight: "rgba(255,255,255,0.26)" },
};

/** Papier (light mode, 2026-12-07); land, water and coast as on /map
 *  (public-map/mapStyle.ts `PAPER_GROUND`). */
const PAPER: typeof MID = {
  land: "#F1EEE8",
  urban: "#EAE6DE",
  park: "#DDE5D0",
  wood: "#D3DDC6",
  sand: "#F3EBD6",
  water: "#C6DCE8",
  waterLine: "#9DB8C8",
  building: "#E2DDD3",
  buildingEdge: "#D2CCC0",
  roadCase: "#DAD4C8",
  road: "#FFFFFF",
  highway: "#F7E3A6",
  highwayCase: "#D9C07F",
  rail: "#C9C3B8",
  path: "#CFC8BB",
  label: "#3A352E",
  labelSoft: "#5E574D",
  waterLabel: "#2E5672",
  halo: "rgba(241,238,232,0.85)",
  relief: { shadow: "rgba(70,56,36,0.3)", highlight: "rgba(255,255,255,0.4)" },
};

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

const roadWidth = (base: number, z18: number): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.6], ["zoom"], 10, base, 18, z18];

const roadClass = (...classes: string[]): ExpressionSpecification =>
  ["match", ["get", "class"], classes, true, false];

/** Karte or Luftbild, either flat or as a globe (2026-11-28, as on /map). */
export type MapGround = "map" | "satellite";
export interface MapView { ground: MapGround; globe: boolean }


/**
 * Both grounds in ONE style (2026-12-12): Karte's layers carry the prefix
 * "map:", Luftbild's "sat:", and only the chosen ground is visible. Switching
 * is a visibility flip (setGround), not a new style — before, setStyle tore
 * the map down and every tile came back coarse-first, which looked like a
 * zoom out. Hidden layers ask for no tiles, so Luftbild never loads heights
 * and Karte never loads imagery until chosen.
 */
export function standardStyle(view: MapView = { ground: "map", globe: false }, theme: Theme = "light"): StyleSpecification {
  const map = groundStyle(theme);
  const sat = satelliteStyle();
  const tag = (prefix: "map" | "sat", layers: LayerSpecification[]): LayerSpecification[] =>
    layers.map((layer) => ({
      ...layer,
      id: `${prefix}:${layer.id}`,
      layout: { ...(layer.layout ?? {}), visibility: (prefix === "map") === (view.ground === "map") ? "visible" : "none" },
    }) as LayerSpecification);
  const style: StyleSpecification = {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: { ...map.sources, ...sat.sources },
    layers: [...tag("map", map.layers), ...tag("sat", sat.layers)],
  };
  if (!view.globe) return style;
  style.projection = { type: "globe" };
  style.sky = GLOBE_SKY;
  return style;
}

export const GLOBE_SKY: SkySpecification = { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 1, 7, 0] };

/** Shows one ground and hides the other, without touching the camera. */
export function setGround(target: { getStyle(): StyleSpecification | undefined; setLayoutProperty(id: string, name: string, value: unknown): unknown }, ground: MapGround) {
  for (const layer of target.getStyle()?.layers ?? []) {
    const prefix = layer.id.split(":")[0];
    if (prefix !== "map" && prefix !== "sat") continue;
    target.setLayoutProperty(layer.id, "visibility", (prefix === "map") === (ground === "map") ? "visible" : "none");
  }
}

/** "I · Luftbild klar": imagery a touch brighter and clearer, main roads and
 *  white names with a dark halo. The OSM coast line drawn over it is gone
 *  (2026-12-12): it never quite matched the imagery's own shore. */
function satelliteStyle(): StyleSpecification {
  const halo = "rgba(0,0,0,0.6)";
  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {
      base: { type: "vector", url: TILES_URL },
      // Through `imagery://` (lib/imageryProtocol): where Esri has no z19
      // (or z18) image, the coarser one fills in instead of a grey tile.
      imagery: { type: "raster", tiles: [IMAGERY_URL], tileSize: 256, maxzoom: 19 },
    },
    layers: [
      { id: "ground", type: "background", paint: { "background-color": "#2A3A44" } },
      {
        id: "imagery", type: "raster", source: "imagery",
        paint: {
          "raster-brightness-min": 0.06, "raster-contrast": 0.12, "raster-saturation": 0.22,
        },
      },
      {
        id: "road-major", type: "line", source: "base", "source-layer": "transportation", minzoom: 8,
        filter: roadClass("primary", "secondary", "tertiary", "motorway", "trunk"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#FFFFFF", "line-opacity": 0.5, "line-width": roadWidth(1, 12) },
      },
      {
        id: "water-name", type: "symbol", source: "base", "source-layer": "water_name",
        layout: { "text-field": NAME, "text-font": FONT_ITALIC, "text-size": 13, "text-max-width": 8 },
        paint: { "text-color": "#FFFFFF", "text-halo-color": halo, "text-halo-width": 1.4 },
      },
      {
        id: "place", type: "symbol", source: "base", "source-layer": "place", minzoom: 9,
        filter: roadClass("village", "town", "city", "suburb", "hamlet"),
        layout: { "text-field": NAME, "text-font": FONT_BOLD, "text-size": 13, "text-max-width": 8 },
        paint: { "text-color": "#FFFFFF", "text-halo-color": halo, "text-halo-width": 1.5 },
      },
    ],
  };
}

function groundStyle(theme: Theme): StyleSpecification {
  const C = theme === "dark" ? MID : PAPER;
  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {
      base: { type: "vector", url: TILES_URL },
      relief: { type: "raster-dem", tiles: [RELIEF_URL], tileSize: 512, encoding: "terrarium", maxzoom: RELIEF_MAXZOOM },
      depth: { type: "raster-dem", tiles: [DEPTH_URL], tileSize: 256, encoding: "terrarium", maxzoom: DEPTH_MAXZOOM },
      // The floor (lib/mapFloor.ts, 2026-12-21): sea and deep water resident
      // from the start, under the tiles' exact water and depth.
      ...floorSources(theme),
    },
    layers: [
      { id: "land", type: "background", paint: { "background-color": C.land } },
      // Relief first, so land fills and water lie over it: it shapes the land
      // and stays out of the sea.
      {
        id: "relief", type: "hillshade", source: "relief",
        paint: { "hillshade-exaggeration": 0.55, "hillshade-shadow-color": C.relief.shadow, "hillshade-highlight-color": C.relief.highlight, "hillshade-accent-color": "rgba(0,0,0,0)" },
      },
      {
        id: "urban", type: "fill", source: "base", "source-layer": "landuse",
        filter: roadClass("residential", "commercial", "retail", "industrial", "suburb", "neighbourhood"),
        paint: { "fill-color": C.urban, "fill-opacity": 0.7 },
      },
      {
        id: "wood", type: "fill", source: "base", "source-layer": "landcover",
        filter: roadClass("wood", "forest"),
        paint: { "fill-color": C.wood, "fill-opacity": 0.75 },
      },
      {
        id: "grass", type: "fill", source: "base", "source-layer": "landcover",
        filter: roadClass("grass", "meadow", "scrub", "wetland"),
        paint: { "fill-color": C.park, "fill-opacity": 0.8 },
      },
      {
        id: "sand", type: "fill", source: "base", "source-layer": "landcover",
        filter: roadClass("sand", "beach"),
        paint: { "fill-color": C.sand },
      },
      { id: "park", type: "fill", source: "base", "source-layer": "park", paint: { "fill-color": C.park, "fill-opacity": 0.7 } },
      {
        id: "pitch", type: "fill", source: "base", "source-layer": "landuse",
        filter: roadClass("pitch", "stadium", "playground", "cemetery", "garden"),
        paint: { "fill-color": C.park, "fill-opacity": 0.7 },
      },
      floorSeaLayer(C.water),
      { id: "water", type: "fill", source: "base", "source-layer": "water", paint: { "fill-color": C.water } },
      floorDepthLayer(),
      floorOverviewLayer(),
      { id: "sea-depth", type: "color-relief", source: "depth", minzoom: TILED_DEPTH_FROM, maxzoom: DEPTH_LAYER_MAXZOOM, paint: { "color-relief-color": theme === "dark" ? SEA_DEPTH : SEA_DEPTH_PAPER, "color-relief-opacity": SEA_DEPTH_OPACITY } },
      {
        id: "waterway", type: "line", source: "base", "source-layer": "waterway",
        paint: { "line-color": C.waterLine, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 16, 2.5] },
      },
      {
        id: "building", type: "fill", source: "base", "source-layer": "building", minzoom: 14,
        paint: {
          "fill-color": C.building,
          "fill-outline-color": C.buildingEdge,
          "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, 1],
        },
      },
      {
        id: "path", type: "line", source: "base", "source-layer": "transportation", minzoom: 14,
        filter: roadClass("path", "track"),
        paint: { "line-color": C.path, "line-width": 1.2, "line-dasharray": [2, 1.5] },
      },
      {
        id: "rail", type: "line", source: "base", "source-layer": "transportation", minzoom: 11,
        filter: roadClass("rail", "transit"),
        paint: { "line-color": C.rail, "line-width": 1.4 },
      },
      {
        id: "road-minor-case", type: "line", source: "base", "source-layer": "transportation", minzoom: 13,
        filter: roadClass("minor", "service"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.roadCase, "line-width": roadWidth(1.5, 16) },
      },
      {
        id: "road-major-case", type: "line", source: "base", "source-layer": "transportation", minzoom: 8,
        filter: roadClass("primary", "secondary", "tertiary"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.roadCase, "line-width": roadWidth(2, 24) },
      },
      {
        id: "road-highway-case", type: "line", source: "base", "source-layer": "transportation", minzoom: 5,
        filter: roadClass("motorway", "trunk"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.highwayCase, "line-width": roadWidth(2.5, 28) },
      },
      {
        id: "road-minor", type: "line", source: "base", "source-layer": "transportation", minzoom: 13,
        filter: roadClass("minor", "service"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.road, "line-width": roadWidth(0.8, 13) },
      },
      {
        id: "road-major", type: "line", source: "base", "source-layer": "transportation", minzoom: 8,
        filter: roadClass("primary", "secondary", "tertiary"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.road, "line-width": roadWidth(1.2, 20) },
      },
      {
        id: "road-highway", type: "line", source: "base", "source-layer": "transportation", minzoom: 5,
        filter: roadClass("motorway", "trunk"),
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": C.highway, "line-width": roadWidth(1.5, 24) },
      },
      {
        id: "ferry", type: "line", source: "base", "source-layer": "transportation",
        filter: roadClass("ferry"),
        paint: { "line-color": C.waterLabel, "line-width": 0.8, "line-opacity": 0.25, "line-dasharray": [3, 3] },
      },
      {
        id: "water-name", type: "symbol", source: "base", "source-layer": "water_name",
        layout: { "text-field": NAME, "text-font": FONT_ITALIC, "text-size": 13, "text-max-width": 8 },
        paint: { "text-color": C.waterLabel, "text-halo-color": C.halo, "text-halo-width": 1 },
      },
      {
        id: "road-name", type: "symbol", source: "base", "source-layer": "transportation_name", minzoom: 14,
        // Ferry routes ("Kiel – Göteborg") are not street names; on the water
        // they were the loudest text on the map.
        filter: ["!", roadClass("ferry")],
        layout: {
          "symbol-placement": "line",
          "text-field": NAME,
          "text-font": FONT,
          "text-size": ["interpolate", ["linear"], ["zoom"], 14, 10.5, 18, 13],
          "text-rotation-alignment": "map",
        },
        paint: { "text-color": C.labelSoft, "text-halo-color": C.halo, "text-halo-width": 1.4 },
      },
      {
        id: "place-minor", type: "symbol", source: "base", "source-layer": "place", minzoom: 12,
        filter: roadClass("suburb", "neighbourhood", "hamlet", "quarter", "isolated_dwelling"),
        layout: {
          "text-field": NAME, "text-font": FONT, "text-size": 12,
          "text-transform": "uppercase", "text-letter-spacing": 0.08, "text-max-width": 8,
        },
        paint: { "text-color": C.labelSoft, "text-halo-color": C.halo, "text-halo-width": 1.4 },
      },
      {
        id: "place-village", type: "symbol", source: "base", "source-layer": "place", minzoom: 9,
        filter: roadClass("village"),
        layout: { "text-field": NAME, "text-font": FONT, "text-size": 13, "text-max-width": 8 },
        paint: { "text-color": C.label, "text-halo-color": C.halo, "text-halo-width": 1.5 },
      },
      {
        id: "place-town", type: "symbol", source: "base", "source-layer": "place",
        filter: roadClass("town", "city"),
        layout: {
          "text-field": NAME, "text-font": FONT_BOLD,
          "text-size": ["interpolate", ["linear"], ["zoom"], 8, 13, 14, 17], "text-max-width": 8,
        },
        paint: { "text-color": C.label, "text-halo-color": C.halo, "text-halo-width": 1.6 },
      },
    ],
  };
}
