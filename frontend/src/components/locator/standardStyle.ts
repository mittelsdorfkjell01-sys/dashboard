import type { LayerSpecification, SkySpecification, StyleSpecification } from "maplibre-gl";
import { DEFAULT_VIEW, depthsRole, globeSky, TILT_SKY, groundParts, plainMapParts, type MapGround, type MapView } from "../../lib/mapLook";
import { GLYPHS_URL, RELIEF_MAXZOOM, RELIEF_URL, SEAFLOOR_MAXZOOM } from "../../lib/mapTileSources";
import { SEAFLOOR_TERRAIN_TILES } from "../../lib/seafloorProtocol";

/** The tilted view's own copies of the heights (2026-12-26): land, and land with the seafloor. */
export const LOCATOR_TERRAIN = "terrain";
export const LOCATOR_TERRAIN_SEA = "terrain-sea";
export const terrainSourceFor = (ground: MapGround) => (ground === "seafloor" ? LOCATOR_TERRAIN_SEA : LOCATOR_TERRAIN);

/**
 * The Spot-Info map's style: the same look as /map (lib/mapLook.ts, since
 * 2026-12-28 Satellit or Meeresboden, no street names).
 * Basemap POIs are not drawn: the map's own pins (OpenStreetMap via
 * Overpass) are the only places on it.
 */
export type { MapGround, MapView };

const PREFIX: Record<MapGround, string> = { satellite: "sat", seafloor: "sea" };
const GROUNDS = Object.keys(PREFIX) as MapGround[];
/** The prefix of a ground's layer ids ("terrain:building"). */
export const groundPrefix = (ground: MapGround) => PREFIX[ground];

/**
 * Both grounds in ONE style (2026-12-12): each ground's layers carry its
 * prefix ("sat:", "sea:") and only the chosen ground is visible. Switching
 * is a visibility flip (setGround), not a new style — setStyle tore the map
 * down and every tile came back coarse-first, which looked like a zoom out.
 * Hidden layers ask for no tiles, so Satellit never loads heights and
 * Meeresboden never loads imagery until chosen.
 */
export function standardStyle(view: MapView = DEFAULT_VIEW): StyleSpecification {
  const sources: StyleSpecification["sources"] = {};
  const layers: LayerSpecification[] = [];
  for (const ground of GROUNDS) {
    const parts = groundParts(ground, view.depths);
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
  sources[LOCATOR_TERRAIN_SEA] = { type: "raster-dem", tiles: [SEAFLOOR_TERRAIN_TILES], tileSize: 512, encoding: "terrarium", maxzoom: SEAFLOOR_MAXZOOM };
  const style: StyleSpecification = { version: 8, glyphs: GLYPHS_URL, sources, layers };
  style.sky = skyFor(view);
  if (view.globe) style.projection = { type: "globe" };
  return style;
}

/** The globe's sky for a ground, or the tilted flat map's (TILT_SKY). */
export function skyFor(view: MapView): SkySpecification {
  return view.globe ? globeSky(view.ground) : TILT_SKY;
}

/** The drawn light map alone, flat: the ground under the spot page's rose. */
export function plainMapStyle(): StyleSpecification {
  const parts = plainMapParts();
  return { version: 8, glyphs: GLYPHS_URL, sources: parts.sources, layers: [...parts.layers, ...parts.names] };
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
