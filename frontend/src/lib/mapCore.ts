import type { LayerSpecification, SkySpecification, StyleSpecification } from "maplibre-gl";
import { DEFAULT_VIEW, depthsRole, globeSky, TILT_SKY, groundParts, plainMapParts, type MapGround, type MapView } from "./mapLook";
import { GLYPHS_URL, RELIEF_MAXZOOM, RELIEF_URL, SEAFLOOR_MAXZOOM } from "./mapTileSources";
import { SEAFLOOR_TERRAIN_TILES } from "./seafloorProtocol";

/**
 * The shared map core (option 44 of the map maturity plan, 2026-12-28; the
 * user chose ONE core for /map and the Spot-Info map): both grounds in one
 * style, the heights a tilted view stands on, the globe's sky, the ground
 * switch. Each map puts its own content on top: /map its weather and spots,
 * Spot-Info its pins and route. A change to a ground (look, layers, terrain)
 * is a change here and in lib/mapLook.ts, nowhere else. Until 2026-12-28
 * /map built one style per ground and swapped it with setStyle.
 * Basemap POIs are not drawn: Spot-Info's own pins (OpenStreetMap via
 * Overpass) are the only places on a map.
 */
export type { MapGround, MapView };

/** The tilted view's own copies of the heights (2026-12-26): land, and land with the seafloor. */
export const TERRAIN_LAND = "terrain";
export const TERRAIN_SEA = "terrain-sea";
export const terrainSourceFor = (ground: MapGround) => (ground === "seafloor" ? TERRAIN_SEA : TERRAIN_LAND);

const PREFIX: Record<MapGround, string> = { satellite: "sat", seafloor: "sea" };
const GROUNDS = Object.keys(PREFIX) as MapGround[];
/** The prefix of a ground's layer ids ("sea:building"). */
export const groundPrefix = (ground: MapGround) => PREFIX[ground];
/** A ground's own layer id, e.g. `groundLayer("seafloor", "building")`. */
export const groundLayer = (ground: MapGround, id: string) => `${PREFIX[ground]}:${id}`;

/**
 * Both grounds in ONE style (Spot-Info since 2026-12-12, /map since
 * 2026-12-28): each ground's layers carry its prefix ("sat:", "sea:") and
 * only the chosen ground is visible. Switching is a visibility flip
 * (setGround), not a new style: setStyle tore the map down, every tile came
 * back coarse-first, and the custom layers had to go in again. Hidden layers
 * ask for no tiles, so Satellit never loads heights and Meeresboden never
 * loads imagery until chosen.
 *
 * Order: every ground's layers, then the map's own `between` (on /map the
 * weather anchor and the coastline), then every ground's names.
 */
export function groundsStyle(view: MapView = DEFAULT_VIEW, { between = [] }: { between?: LayerSpecification[] } = {}): StyleSpecification {
  const sources: StyleSpecification["sources"] = {};
  const layers: LayerSpecification[] = [];
  const names: LayerSpecification[] = [];
  const own = (layer: LayerSpecification, ground: MapGround) => ({
    ...layer,
    id: groundLayer(ground, layer.id),
    layout: { ...(layer.layout ?? {}), visibility: shown(layer, ground === view.ground, view.depths) ? "visible" : "none" },
  }) as LayerSpecification;
  for (const ground of GROUNDS) {
    const parts = groundParts(ground, view.depths);
    Object.assign(sources, parts.sources);
    layers.push(...parts.layers.map((layer) => own(layer, ground)));
    names.push(...parts.names.map((layer) => own(layer, ground)));
  }
  sources[TERRAIN_LAND] = { type: "raster-dem", tiles: [RELIEF_URL], tileSize: 512, encoding: "terrarium", maxzoom: RELIEF_MAXZOOM };
  sources[TERRAIN_SEA] = { type: "raster-dem", tiles: [SEAFLOOR_TERRAIN_TILES], tileSize: 512, encoding: "terrarium", maxzoom: SEAFLOOR_MAXZOOM };
  const style: StyleSpecification = { version: 8, glyphs: GLYPHS_URL, sources, layers: [...layers, ...between, ...names] };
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
