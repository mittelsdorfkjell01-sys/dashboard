import type { LayerSpecification, SkySpecification, StyleSpecification } from "maplibre-gl";
import { DEFAULT_VIEW, globeSky, groundParts, type MapGround, type MapView } from "../../lib/mapLook";
import type { MapTheme } from "../../lib/mapTheme";
import { GLYPHS_URL } from "../../lib/mapTileSources";

/**
 * The Spot-Info map's style: the same look as /map (lib/mapLook.ts, since
 * 2026-12-25 Gelände, Karte or Satellit, light by default, no street names).
 * Basemap POIs are not drawn: the map's own pins (OpenStreetMap via
 * Overpass) are the only places on it.
 */
export type { MapGround, MapView };

const PREFIX: Record<MapGround, string> = { terrain: "terrain", map: "map", satellite: "sat" };
const GROUNDS = Object.keys(PREFIX) as MapGround[];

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
    const parts = groundParts(ground, theme);
    Object.assign(sources, parts.sources);
    for (const layer of [...parts.layers, ...parts.names]) {
      layers.push({
        ...layer,
        id: `${PREFIX[ground]}:${layer.id}`,
        layout: { ...(layer.layout ?? {}), visibility: ground === view.ground ? "visible" : "none" },
      } as LayerSpecification);
    }
  }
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

/** Shows one ground and hides the others, without touching the camera. */
export function setGround(target: { getStyle(): StyleSpecification | undefined; setLayoutProperty(id: string, name: string, value: unknown): unknown }, ground: MapGround) {
  for (const layer of target.getStyle()?.layers ?? []) {
    const prefix = layer.id.split(":")[0];
    const owner = GROUNDS.find((candidate) => PREFIX[candidate] === prefix);
    if (!owner) continue;
    target.setLayoutProperty(layer.id, "visibility", owner === ground ? "visible" : "none");
  }
}
