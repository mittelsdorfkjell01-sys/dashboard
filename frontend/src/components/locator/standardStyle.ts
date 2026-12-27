import type { LayerSpecification, SkySpecification, StyleSpecification } from "maplibre-gl";
import { DEFAULT_VIEW, depthsRole, globeSky, groundParts, type MapGround, type MapView } from "../../lib/mapLook";
import type { MapTheme } from "../../lib/mapTheme";
import { GLYPHS_URL, RELIEF_MAXZOOM, RELIEF_URL, SEAFLOOR_MAXZOOM } from "../../lib/mapTileSources";
import { SEAFLOOR_TILES } from "../../lib/seafloorProtocol";

/** The tilted view's own copies of the heights (2026-12-26): land, and land with the seafloor. */
export const LOCATOR_TERRAIN = "terrain";
export const LOCATOR_TERRAIN_SEA = "terrain-sea";
export const terrainSourceFor = (ground: MapGround) => (ground === "seafloor" ? LOCATOR_TERRAIN_SEA : LOCATOR_TERRAIN);

/**
 * The Spot-Info map's style: the same look as /map (lib/mapLook.ts, since
 * 2026-12-25 Gelände, Karte or Satellit, light by default, no street names).
 * Basemap POIs are not drawn: the map's own pins (OpenStreetMap via
 * Overpass) are the only places on it.
 */
export type { MapGround, MapView };

const PREFIX: Record<MapGround, string> = { terrain: "terrain", map: "map", satellite: "sat", seafloor: "sea" };
const GROUNDS = Object.keys(PREFIX) as MapGround[];
/** The prefix of a ground's layer ids ("terrain:building"). */
export const groundPrefix = (ground: MapGround) => PREFIX[ground];

/**
 * All three grounds in ONE style (2026-12-12): each ground's layers carry
 * its prefix ("terrain:", "map:", "sat:") and only the chosen ground is
 * visible. Switching is a visibility flip (setGround), not a new style —
 * setStyle tore the map down and every tile came back coarse-first, which
 * looked like a zoom out. Hidden layers ask for no tiles, so Satellit never
 * loads heights and Gelände never loads imagery until chosen.
 */
export function standardStyle(view: MapView = DEFAULT_VIEW, theme: MapTheme = "light"): StyleSpecification {
  const sources: StyleSpecification["sources"] = {};
  const layers: LayerSpecification[] = [];
  for (const ground of GROUNDS) {
    const parts = groundParts(ground, theme, view.depths);
    Object.assign(sources, parts.sources);
    for (const layer of [...parts.layers, ...parts.names]) {
      layers.push({
        ...layer,
        id: `${PREFIX[ground]}:${layer.id}`,
        layout: { ...(layer.layout ?? {}), visibility: shown(layer, ground === view.ground, view.depths) ? "visible" : "none" },
      } as LayerSpecification);
    }
  }
  sources[LOCATOR_TERRAIN] = { type: "raster-dem", tiles: [RELIEF_URL], tileSize: 512, encoding: "terrarium", maxzoom: RELIEF_MAXZOOM };
  sources[LOCATOR_TERRAIN_SEA] = { type: "raster-dem", tiles: [SEAFLOOR_TILES], tileSize: 512, encoding: "terrarium", maxzoom: SEAFLOOR_MAXZOOM };
  const style: StyleSpecification = { version: 8, glyphs: GLYPHS_URL, sources, layers };
  if (!view.globe) return style;
  style.projection = { type: "globe" };
  style.sky = globeSky(view.ground, theme);
  return style;
}

/** The globe's sky for a ground and theme (set when the globe is switched on). */
export function skyFor(view: MapView, theme: MapTheme): SkySpecification {
  return view.globe ? globeSky(view.ground, theme) : {};
}

/** A ground's layer is drawn when its ground is chosen and, for a depth layer, the depths match. */
function shown(layer: { metadata?: unknown }, groundChosen: boolean, depths: boolean): boolean {
  const role = depthsRole(layer);
  return groundChosen && (role === undefined || role === depths);
}

/** Shows one ground (with or without its depth layers) and hides the others, without touching the camera. */
export function setGround(target: { getStyle(): StyleSpecification | undefined; setLayoutProperty(id: string, name: string, value: unknown): unknown }, ground: MapGround, depths = false) {
  for (const layer of target.getStyle()?.layers ?? []) {
    const prefix = layer.id.split(":")[0];
    const owner = GROUNDS.find((candidate) => PREFIX[candidate] === prefix);
    if (!owner) continue;
    target.setLayoutProperty(layer.id, "visibility", shown(layer, owner === ground, depths) ? "visible" : "none");
  }
}
