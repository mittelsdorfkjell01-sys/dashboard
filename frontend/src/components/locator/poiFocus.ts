import type { Map as MapLibreMap } from "maplibre-gl";

/** How far the first tap on a place zooms in, desktop only (2026-12-26: 14 → 14.5). */
export const POI_FOCUS_ZOOM_IN = 0.5;
/** Slow on purpose: the map glides to the place rather than jumping. */
export const POI_FOCUS_DURATION = 1400;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The camera for the places' card row (2026-12-26), shared by the spot page's
 * map and /map: every chosen place glides to the middle of the map. On a
 * desktop the first tap also zooms in by half a step; switching places keeps
 * that zoom, and a tap into nothing (`release`) zooms back out to where it
 * was. On a phone the zoom never changes.
 */
export function createPoiFocus() {
  let baseZoom: number | null = null;
  return {
    focus(map: MapLibreMap, lngLat: [number, number], { zoomIn, desktop }: { zoomIn: boolean; desktop: boolean }) {
      let zoom = map.getZoom();
      if (desktop && zoomIn && baseZoom === null) {
        baseZoom = zoom;
        zoom = Math.min(map.getMaxZoom(), zoom + POI_FOCUS_ZOOM_IN);
      }
      // Padding left by an earlier flight (a spot tap keeps room for its
      // bar) would put the place off the middle, so it is cleared here.
      map.easeTo({
        center: lngLat,
        zoom,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        duration: reducedMotion() ? 0 : POI_FOCUS_DURATION,
        essential: false,
      });
    },
    /** The row closed by a tap into nothing: back to the zoom before the first tap. */
    release(map: MapLibreMap | null) {
      const base = baseZoom;
      baseZoom = null;
      if (!map || base === null || map.getZoom() <= base) return;
      map.easeTo({ zoom: base, duration: reducedMotion() ? 0 : POI_FOCUS_DURATION, essential: false });
    },
    /** Forget the zoom without moving (the row closed for another reason). */
    reset() { baseZoom = null; },
  };
}
export type PoiFocus = ReturnType<typeof createPoiFocus>;
