import type { Map as MapLibreMap } from "maplibre-gl";
import { cameraEase, straightZoomDuration, zoomStraight } from "../../lib/straightZoom";

/** How far the first tap on a place zooms in, desktop only (2026-12-26: 14 → 14.5). */
export const POI_FOCUS_ZOOM_IN = 0.5;
/** Slow on purpose: the map glides to the place rather than jumping. */
export const POI_FOCUS_DURATION = 1400;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const NO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The camera for the places' card row, shared by the spot page's map and
 * /map: every chosen place glides to the middle of the map. On a desktop the
 * first tap also zooms in by half a step (2026-12-26); switching places keeps
 * that zoom. A second tap on the chosen place's pin zooms in as far as the
 * map goes, phone and desktop alike (2026-12-27). A tap into nothing
 * (`release`) zooms back out to where it was before the first tap.
 */
export function createPoiFocus() {
  let baseZoom: number | null = null;
  let chosenId: string | null = null;
  return {
    focus(map: MapLibreMap, poi: { id: string; lngLat: [number, number] }, { zoomIn, desktop }: { zoomIn: boolean; desktop: boolean }) {
      const again = zoomIn && poi.id === chosenId;
      chosenId = poi.id;
      if (again) {
        baseZoom ??= map.getZoom();
        // Padding left by an earlier flight (a spot tap keeps room for its
        // bar) would put the place off the middle, so it is cleared here.
        zoomStraight(map, poi.lngLat, map.getMaxZoom(), { padding: NO_PADDING });
        return;
      }
      let zoom = map.getZoom();
      if (desktop && zoomIn && baseZoom === null) {
        baseZoom = zoom;
        zoom = Math.min(map.getMaxZoom(), zoom + POI_FOCUS_ZOOM_IN);
      }
      map.easeTo({
        center: poi.lngLat,
        zoom,
        padding: NO_PADDING,
        duration: reducedMotion() ? 0 : POI_FOCUS_DURATION,
        essential: false,
      });
    },
    /** The row closed by a tap into nothing: back to the zoom before the first tap. */
    release(map: MapLibreMap | null) {
      const base = baseZoom;
      baseZoom = null;
      chosenId = null;
      if (!map || base === null || map.getZoom() <= base) return;
      map.easeTo({ zoom: base, duration: reducedMotion() ? 0 : straightZoomDuration(map.getZoom(), base), easing: cameraEase, essential: false });
    },
    /** Forget the zoom without moving (the row closed for another reason). */
    reset() { baseZoom = null; chosenId = null; },
  };
}
export type PoiFocus = ReturnType<typeof createPoiFocus>;
