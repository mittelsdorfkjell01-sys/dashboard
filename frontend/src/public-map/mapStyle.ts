import { LngLat } from "maplibre-gl";
import type { LayerSpecification, Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { DEFAULT_VIEW, globeSky, groundParts, RELIEF_SOURCE, type MapGround, type MapView } from "../lib/mapLook";
import type { MapTheme } from "../lib/mapTheme";
import { GLYPHS_URL, RELIEF_MAXZOOM, RELIEF_URL, SEAFLOOR_MAXZOOM, VECTOR_TILEJSON_URL as TILES_URL } from "../lib/mapTileSources";
import { SEAFLOOR_TILES } from "../lib/seafloorProtocol";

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
/** Meeresboden stands on the seafloor, twice as high (2026-12-26, owner's pick). */
export const SEAFLOOR_EXAGGERATION = 2;
/** The tilted view's own copy of the relief, so hillshade and terrain do not share one source. */
export const TERRAIN_SOURCE = "terrain";

export function terrainExaggeration(ground: MapGround): number {
  return ground === "seafloor" ? SEAFLOOR_EXAGGERATION : TERRAIN_EXAGGERATION;
}

/** `surface`: the water mask stays on the sea surface (0 m) even over the seafloor. */
function withTerrainSource(style: StyleSpecification, view: GroundView, surface = false): StyleSpecification {
  if (view.globe) return style;
  const seafloor = view.ground === "seafloor" && !surface;
  const tiles = seafloor ? [SEAFLOOR_TILES] : [RELIEF_URL];
  return { ...style, sources: { ...style.sources, [TERRAIN_SOURCE]: { type: "raster-dem", tiles, tileSize: 512, encoding: "terrarium", maxzoom: seafloor ? SEAFLOOR_MAXZOOM : RELIEF_MAXZOOM } } };
}

/** The deepest seafloor in Europe's data (m), with room to spare. */
const DEEPEST_M = 6000;

/**
 * Over a deep seafloor MapLibre's far plane, taken from the centre tile's
 * lowest point, cut off deeper ground beside a shallow centre: black holes
 * in the canyon (found in the draft, 2026-12-26). The terrain is told it
 * may reach the deepest seafloor everywhere.
 */
export function reachDeepest(map: MapLibreMap) {
  const terrain = (map as unknown as { terrain?: { exaggeration: number; getMinTileElevationForLngLatZoom(at: LngLat, zoom: number): number; swdDeep?: boolean } }).terrain;
  if (!terrain || terrain.swdDeep) return;
  const own = terrain.getMinTileElevationForLngLatZoom.bind(terrain);
  terrain.getMinTileElevationForLngLatZoom = (at, zoom) => Math.min(own(at, zoom), -DEEPEST_M * terrain.exaggeration * 1.1);
  terrain.swdDeep = true;
}

interface ElevationSource { getElevationForLngLat(at: LngLat, zoom: number): number; getElevationForLngLatZoom(at: LngLat, zoom: number): number }

/**
 * The weather stays on the water (2026-12-26: "der Wind verhält sich, als
 * wäre das Wasser da"): the custom layers place themselves through
 * `map.project` and `queryTerrainElevation`, and over a seafloor these
 * would put them on the sea bed. For those two calls the ground is lifted
 * to 0 m wherever it lies lower; the map's own drawing is untouched.
 */
export function keepWeatherOnSurface(map: MapLibreMap) {
  const patched = map as unknown as { swdSurface?: boolean; terrain?: ElevationSource | null };
  if (patched.swdSurface) return;
  patched.swdSurface = true;
  const surfaceOf = (terrain: ElevationSource): ElevationSource => {
    const surface = Object.create(terrain) as ElevationSource;
    surface.getElevationForLngLat = (at, zoom) => Math.max(0, terrain.getElevationForLngLat(at, zoom));
    surface.getElevationForLngLatZoom = (at, zoom) => Math.max(0, terrain.getElevationForLngLatZoom(at, zoom));
    return surface;
  };
  const onSurface = <T>(run: () => T): T => {
    const terrain = patched.terrain;
    if (!terrain) return run();
    patched.terrain = surfaceOf(terrain);
    try { return run(); } finally { patched.terrain = terrain; }
  };
  const project = map.project.bind(map);
  const elevation = map.queryTerrainElevation.bind(map);
  map.project = (at) => onSurface(() => project(at));
  map.queryTerrainElevation = (at) => onSurface(() => elevation(at));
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
export function syncTerrain(map: MapLibreMap, tilted = map.getPitch() > 0.5, software = isSoftwareRendered(map), exaggeration = TERRAIN_EXAGGERATION, source = TERRAIN_SOURCE) {
  const want = tilted && map.getProjection()?.type !== "globe" && Boolean(map.getSource(source)) && !software;
  const has = map.getTerrain();
  if (want && (has?.exaggeration !== exaggeration || has?.source !== source)) {
    map.setTerrain({ source, exaggeration });
    reachDeepest(map);
  } else if (!want && has) map.setTerrain(null);
}

/**
 * 3D (2026-12-27): Gelände and Meeresboden tilt and turn (two fingers, a
 * right-button drag), Karte and Satellit stay flat and north-up, and so does
 * the globe. Switching to a flat ground levels the view and turns north up.
 */
export function groundTilts(view: GroundView): boolean {
  return !view.globe && (view.ground === "terrain" || view.ground === "seafloor");
}

/** Allows or locks tilting and turning on `map`; a locked map is levelled
 *  and turned north-up at once (callers bridge it with the ground still). */
export function setGroundCamera(map: MapLibreMap, free: boolean) {
  if (!free && (map.getPitch() > 0 || map.getBearing() !== 0)) map.jumpTo({ pitch: 0, bearing: 0 });
  map.setMaxPitch(free ? MAX_PITCH : 0);
  const turn = (map.dragRotate as unknown as { _mouseRotate?: { enable(): void; disable(): void } })._mouseRotate;
  if (free) {
    map.touchZoomRotate.enableRotation();
    turn?.enable();
    map.keyboard.enableRotation();
  } else {
    map.touchZoomRotate.disableRotation();
    turn?.disable();
    map.keyboard.disableRotation();
  }
}

/**
 * Tilting with the pressed wheel too (2026-12-26, "rechtes Mausrad und
 * Ziehen"): MapLibre tilts on a right-button drag only. Up and down tilts,
 * as with the right button; nothing turns.
 */
export function tiltWithMiddleButton(map: MapLibreMap): () => void {
  const canvas = map.getCanvasContainer();
  let last: number | null = null;
  const down = (event: PointerEvent) => {
    if (event.button !== 1) return;
    event.preventDefault();
    last = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    if (last === null) return;
    const dy = event.clientY - last;
    last = event.clientY;
    map.jumpTo({ pitch: Math.min(map.getMaxPitch(), Math.max(0, map.getPitch() - dy * 0.5)) });
  };
  const up = (event: PointerEvent) => {
    if (last === null) return;
    last = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    map.fire("pitchend");
  };
  // The browser's own auto-scroll on a middle click would fight the drag.
  const noAutoScroll = (event: MouseEvent) => { if (event.button === 1) event.preventDefault(); };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("mousedown", noAutoScroll);
  return () => {
    canvas.removeEventListener("pointerdown", down);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerup", up);
    canvas.removeEventListener("pointercancel", up);
    canvas.removeEventListener("mousedown", noAutoScroll);
  };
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
  }, view, true), view);
}

export function groundStyle(view: GroundView = DEFAULT_VIEW, theme: MapTheme = "light"): StyleSpecification {
  const parts = groundParts(view.ground, theme, view.depths);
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
  // Dark, not white: no light rim along the coast over the seafloor (2026-12-26).
  seafloor: "rgba(6,34,58,0.45)",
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
  const coast = view.ground === "satellite" || view.ground === "seafloor" ? COAST[view.ground] : theme === "dark" ? COAST.dark : COAST[view.ground];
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
