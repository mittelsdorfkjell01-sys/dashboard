import { LngLat } from "maplibre-gl";
import type { LayerSpecification, Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { DEFAULT_VIEW, globeSky, groundParts, RELIEF_SOURCE, type MapGround, type MapView } from "../lib/mapLook";
import type { MapTheme } from "../lib/mapTheme";
import { GLYPHS_URL, RELIEF_MAXZOOM, RELIEF_URL, VECTOR_TILEJSON_URL as TILES_URL } from "../lib/mapTileSources";

/**
 * The style of the public map: Gelände, Karte or Satellit, flat or as a
 * globe, light or dark — the parts and colours live in lib/mapLook.ts
 * (2026-12-25, shared with the Spot-Info map). Before: "Papier" in light and
 * "Schiefer und Sand" in dark mode, Karte or Luftbild (2026-11-28 to 12-25).
 *
 * ONE style since stage 2 (2026-12-05): the ground, then the weather layers
 * (custom layers, inserted before `NAMES_FROM`), then relief, coastline and
 * names, then the spots. A hidden WATER MASK map stays for the wave colour.
 */
export type { MapGround };
export type GroundView = MapView;

/** Close to a spot the ground gains its detail from this zoom. */
export const DETAIL_FROM = 10.5;

/**
 * Tilting (2026-12-26, user decision; replaces "always flat" of 2026-12-25):
 * the map starts flat and tilts only on purpose — two fingers on a phone,
 * right-click and drag on a computer — so the particles can be seen running
 * over the terrain. Tilted, the ground stands on real terrain; flat it
 * carries none, so the overview costs nothing extra. The globe never tilts.
 */
export const MAX_PITCH = 60;
export const TERRAIN_EXAGGERATION = 1.5;
/** The tilted view's own copy of the relief, so hillshade and terrain do not share one source. */
export const TERRAIN_SOURCE = "terrain";

function withTerrainSource(style: StyleSpecification, view: GroundView): StyleSpecification {
  if (view.globe) return style;
  return { ...style, sources: { ...style.sources, [TERRAIN_SOURCE]: { type: "raster-dem", tiles: [RELIEF_URL], tileSize: 512, encoding: "terrarium", maxzoom: RELIEF_MAXZOOM } } };
}

/** WebGL drawn by the CPU (SwiftShader, llvmpipe, …): no GPU to carry it. */
const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i;
const softwareCanvases = new WeakMap<HTMLCanvasElement, boolean>();

/** Whether the map's WebGL runs without a GPU. Asked once per canvas. */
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

/** Terrain on while tilted, off when flat. Without a GPU the view still
 *  tilts, but flat: the terrain mesh made every frame about ten times slower
 *  there (measured 2026-12-23, SwiftShader). */
export function syncTerrain(map: MapLibreMap, tilted = map.getPitch() > 0.5, software = isSoftwareRendered(map)) {
  const want = tilted && map.getProjection()?.type !== "globe" && Boolean(map.getSource(TERRAIN_SOURCE)) && !software;
  const has = Boolean(map.getTerrain());
  if (want && !has) map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: TERRAIN_EXAGGERATION });
  else if (!want && has) map.setTerrain(null);
}

function projection(style: StyleSpecification, view: GroundView): StyleSpecification {
  if (!view.globe) return style;
  return { ...style, projection: { type: "globe" } };
}

/** Water white on black: the mask that cuts the wave colour at the real coast. */
export function waterMaskStyle(view: GroundView = DEFAULT_VIEW): StyleSpecification {
  // Tilted, the mask stands on the same terrain as the ground, or the cut misses the coast.
  return projection(withTerrainSource({
    version: 8,
    sources: { base: { type: "vector", url: TILES_URL } },
    layers: [
      { id: "land", type: "background", paint: { "background-color": "#000000" } },
      { id: "water", type: "fill", source: "base", "source-layer": "water", paint: { "fill-color": "#ffffff", "fill-antialias": true } },
    ],
  }, view), view);
}

export function groundStyle(view: GroundView = DEFAULT_VIEW, theme: MapTheme = "light"): StyleSpecification {
  const parts = groundParts(view.ground, theme);
  const sources = { ...parts.sources };
  const style: StyleSpecification = { version: 8, glyphs: GLYPHS_URL, sources, layers: [...parts.layers, ...overField(view, theme), ...parts.names] };
  if (view.globe) style.sky = globeSky(view.ground, theme);
  return projection(withTerrainSource(style, view), view);
}

/** The first layer above the weather: the custom layers go in before it. */
export const NAMES_FROM = "relief-over";

const COAST: Record<MapGround | "dark", string> = {
  terrain: "rgba(40,60,80,0.35)",
  map: "rgba(40,60,80,0.35)",
  dark: "rgba(224,237,250,0.4)",
  satellite: "rgba(255,255,255,0.45)",
};

/** Relief and coastline over the colour field, wind map only (showCoastline). */
function overField(view: GroundView, theme: MapTheme): LayerSpecification[] {
  // The relief again ABOVE the colour field (2026-12-02), so the terrain
  // keeps its shape under a strong wind colour; shadows only. Without a
  // relief (Karte, Satellit) the layer still marks where the names begin
  // (`NAMES_FROM`), so it stays, hidden.
  const reliefOver: LayerSpecification = view.ground === "terrain"
    ? { id: NAMES_FROM, type: "hillshade", source: RELIEF_SOURCE, layout: { visibility: "none" }, paint: { "hillshade-exaggeration": 0.45, "hillshade-shadow-color": "rgba(40,32,20,0.38)", "hillshade-highlight-color": "rgba(255,255,255,0.1)", "hillshade-accent-color": "rgba(0,0,0,0)" } }
    : { id: NAMES_FROM, type: "background", layout: { visibility: "none" }, paint: { "background-color": "rgba(0,0,0,0)" } };
  const coast = view.ground === "satellite" ? COAST.satellite : theme === "dark" ? COAST.dark : COAST[view.ground];
  return [
    reliefOver,
    // The coastline ABOVE the colour field, so the land stays readable
    // under a full wind field (2026-11-20).
    { id: "coastline", type: "line", source: "base", "source-layer": "water", paint: { "line-color": coast, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.4, 10, 0.8] }, layout: { visibility: "none" } },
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
