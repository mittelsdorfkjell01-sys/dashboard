import type { Map as MapLibreMap } from "maplibre-gl";
import { deepestImageryLevel } from "./imageryCoverage";

/**
 * On Satellit the map zooms only as deep as Esri has pictures where it looks
 * (2026-12-26): Dakhla stops at z17, Tarifa reaches z20, and past the last
 * real level every tile is a blown-up coarser one. Used by /map and the spot
 * page's map.
 *
 * The imagery is a 256 px raster: MapLibre draws map zoom `m` from level
 * `round(m + 1)`. Level L is the one in use below L − 0.5, so the cap sits
 * just under that — at most a 1.4× stretch of the deepest real picture.
 */
export function imageryZoomCap(level: number): number {
  return level - 0.51;
}

/** The centre is looked up again once it moved by about a kilometre. */
const AREA_DECIMALS = 2;

export interface ImageryZoom {
  /** Call after the ground changed. */
  refresh(): void;
  dispose(): void;
}

export function followImageryZoom(
  map: MapLibreMap,
  { maxZoom, active }: { maxZoom: number; active: () => boolean },
): ImageryZoom {
  let sequence = 0;
  let disposed = false;
  let lastArea = "";
  let lastCap = maxZoom;

  const setCap = (cap: number) => {
    if (map.getMaxZoom() !== cap) map.setMaxZoom(cap);
  };

  const apply = (cap: number) => {
    lastCap = cap;
    // Zoomed in deeper than the pictures go (panned into a coarser area):
    // glide out to the deepest real level, then hold the limit there.
    if (map.getZoom() > cap + 0.01) {
      if (map.isMoving()) return;
      map.easeTo({ zoom: cap, duration: 300 });
      return;
    }
    setCap(cap);
  };

  const update = () => {
    if (disposed) return;
    if (!active()) {
      sequence += 1;
      lastArea = "";
      setCap(maxZoom);
      return;
    }
    const { lat, lng } = map.getCenter();
    const area = `${lat.toFixed(AREA_DECIMALS)}/${lng.toFixed(AREA_DECIMALS)}`;
    if (area === lastArea) { apply(lastCap); return; }
    const ticket = ++sequence;
    void deepestImageryLevel(lat, lng).then((level) => {
      if (disposed || ticket !== sequence || !active()) return;
      lastArea = area;
      // Unknown (tilemap not reachable): no limit beyond the map's own.
      apply(level === undefined ? maxZoom : Math.min(maxZoom, imageryZoomCap(level)));
    });
  };

  map.on("moveend", update);
  update();
  return {
    refresh: update,
    dispose: () => { disposed = true; map.off("moveend", update); },
  };
}
