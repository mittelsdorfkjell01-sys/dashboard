import type { LngLatLike, Map as MapLibreMap } from "maplibre-gl";
import { cubicBezier } from "../public-map/clusterFocus";

/**
 * A calm ease for camera zooms (2026-12-27): starts and lands softly. The
 * house curve starts at full speed, which made a zoom onto a group feel
 * abrupt ("zoomt sehr schnell").
 */
export const cameraEase = cubicBezier(0.42, 0, 0.25, 1);

/** Slow on purpose (2026-12-27): a zoom takes longer the further it goes. */
export function straightZoomDuration(fromZoom: number, toZoom: number): number {
  return Math.round(Math.min(2200, Math.max(1100, 800 + 320 * Math.abs(toZoom - fromZoom))));
}

type Padding = { top: number; right: number; bottom: number; left: number };

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The point the padding leaves in the middle, in canvas pixels. */
function paddedCentre(map: MapLibreMap): { x: number; y: number } {
  const canvas = map.getCanvas();
  const { top = 0, right = 0, bottom = 0, left = 0 } = map.getPadding();
  const padding = { top, right, bottom, left };
  return {
    x: padding.left + (canvas.clientWidth - padding.left - padding.right) / 2,
    y: padding.top + (canvas.clientHeight - padding.top - padding.bottom) / 2,
  };
}

/** Applies a new padding without moving the view. Animating the padding
 *  during a zoom made the target swerve (2026-12-25). */
export function padInPlace(map: MapLibreMap, padding: Padding) {
  const canvas = map.getCanvas();
  const x = padding.left + (canvas.clientWidth - padding.left - padding.right) / 2;
  const y = padding.top + (canvas.clientHeight - padding.top - padding.bottom) / 2;
  map.jumpTo({ padding, center: map.unproject([x, y]) });
}

/**
 * The fixed point of a zoom that carries `p0` to `centre` while the scale
 * changes by `scale`: zooming around it moves every point radially, so the
 * target travels a straight line to the middle. Pure, screen pixels.
 */
export function zoomFixedPoint(p0: { x: number; y: number }, centre: { x: number; y: number }, scale: number) {
  return {
    x: (centre.x - p0.x * scale) / (1 - scale),
    y: (centre.y - p0.y * scale) / (1 - scale),
  };
}

/**
 * Zooms straight onto a place (2026-12-27, "einfach direkt und smooth"):
 * the map zooms around one fixed point, chosen so that the place ends in the
 * middle — like a wheel zoom, the place runs a straight line to the middle
 * and the map never swings out. flyTo bent the path (on the globe it turned
 * the sphere) and easeTo let the place drift outward first.
 *
 * A place the zoom hardly changes (under one step) is simply eased to; one
 * out of view is flown to.
 */
export function zoomStraight(
  map: MapLibreMap,
  target: LngLatLike,
  zoom: number,
  options: { duration?: number; padding?: Padding } = {},
) {
  if (options.padding) padInPlace(map, options.padding);
  const startZoom = map.getZoom();
  const endZoom = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), zoom));
  const duration = reducedMotion() ? 0 : options.duration ?? straightZoomDuration(startZoom, endZoom);
  const centre = paddedCentre(map);
  const p0 = map.project(target);
  const canvas = map.getCanvas();
  const onScreen = p0.x >= 0 && p0.y >= 0 && p0.x <= canvas.clientWidth && p0.y <= canvas.clientHeight;
  // Out of view (a search hit, a region): a flight across, its peak pinned
  // to the start zoom so it never zooms out on the way.
  if (!onScreen && duration > 0) {
    map.flyTo({ center: target, zoom: endZoom, duration, easing: cameraEase, minZoom: Math.min(startZoom, endZoom), essential: false });
    return;
  }
  if (Math.abs(endZoom - startZoom) < 1 || duration === 0) {
    map.easeTo({ center: target, zoom: endZoom, duration, easing: cameraEase, essential: false });
    return;
  }
  const fixed = zoomFixedPoint(p0, centre, 2 ** (endZoom - startZoom));
  map.easeTo({ zoom: endZoom, around: map.unproject([fixed.x, fixed.y]), duration, easing: cameraEase, essential: false });
}
