/**
 * Where a tap on a group of spots flies (2026-12-04, "Aufblühen"). Before,
 * the map flew only to the zoom where the group first split, capped where
 * single dots began, so the dots often still lay on top of each other.
 *
 * Now: as close as a tap on one spot (`closeZoom`, 2026-12-06),
 * and in any case far enough in that every spot of the group that CAN stand
 * apart on this map does, with room for a name line on top — yet never so
 * far that a spot of the group leaves the view. Spots that never part (the
 * same place twice) stay a group even at the deepest zoom.
 *
 * Pure: points are screen pixels at the current zoom.
 */

/** Distance at which two dots and a name line beneath them stand clear. */
export const SEPARATION_PX = 30;
/** Extra zoom beyond bare separation, so names find room (idea B). */
const NAME_ROOM = 0.5;

export interface ClusterFocusInput {
  points: ReadonlyArray<{ x: number; y: number }>;
  zoom: number;
  maxZoom: number;
  /** The zoom a tap on a single spot lands at: the group flies as close,
   *  as long as all of it stays in view. */
  closeZoom?: number;
  view: { width: number; height: number };
  /** Kept clear on every side, in px. */
  padding: number;
}

export function clusterFocus({ points, zoom, maxZoom, closeZoom = -Infinity, view, padding }: ClusterFocusInput): { zoom: number; center: { x: number; y: number } } {
  if (!points.length) return { zoom: Math.min(maxZoom, zoom + 2), center: { x: view.width / 2, y: view.height / 2 } };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const room = (size: number) => Math.max(size - 2 * padding, 1);
  const fit = zoom + Math.log2(Math.min(room(view.width) / Math.max(x1 - x0, 1e-6), room(view.height) / Math.max(y1 - y0, 1e-6)));

  // The closest pair that can still part before the deepest zoom.
  let closest = Infinity;
  const reach = 2 ** (maxZoom - zoom);
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const distance = Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y);
      if (distance * reach >= SEPARATION_PX && distance < closest) closest = distance;
    }
  }
  const apart = closest === Infinity ? maxZoom : zoom + Math.log2(SEPARATION_PX / closest) + NAME_ROOM;
  const target = Math.max(zoom, Math.min(maxZoom, fit, Math.max(apart, zoom + 1, closeZoom)));
  return { zoom: target, center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } };
}

/** CSS `cubic-bezier()` as a function of time, for MapLibre's `easing`. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (u: number, a: number, b: number) => 3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let lo = 0, hi = 1, u = t;
    for (let i = 0; i < 24; i++) {
      if (at(u, x1, x2) < t) lo = u; else hi = u;
      u = (lo + hi) / 2;
    }
    return at(u, y1, y2);
  };
}

/** The house curve (`--sw-ease`, DESIGN.md Motion). */
export const houseEase = cubicBezier(0.22, 1, 0.36, 1);
