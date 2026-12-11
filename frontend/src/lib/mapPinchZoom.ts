import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Pinch zoom for a MapLibre map whose own zoom handlers are off — a locked
 * locator map or a picker that leaves the plain wheel to the page.
 *
 * A laptop trackpad pinch reaches the browser as a wheel event with `ctrlKey`
 * set (as does Ctrl + mouse wheel). Unhandled, it zooms the whole page instead
 * of the map; only the +/- buttons then zoomed the map (2026-12-06). A plain
 * wheel is never taken, so the page keeps scrolling over the map.
 *
 * With `touch`, a two-finger pinch zooms the map too; one finger keeps
 * scrolling the page. The element should carry `touch-action: pan-x pan-y`, so
 * the browser leaves the pinch to us instead of zooming the page.
 *
 * `enabled` is read on every event, so the caller can hand over to MapLibre's
 * own handlers (e.g. once the map is activated) without re-attaching.
 */
export function attachPinchZoom(
  element: HTMLElement,
  map: MapLibreMap,
  options: { enabled?: () => boolean; touch?: boolean } = {},
): () => void {
  const enabled = options.enabled ?? (() => true);

  const zoomAround = (zoom: number, clientX: number, clientY: number) => {
    const rect = map.getCanvas().getBoundingClientRect();
    const target = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), zoom));
    map.easeTo({
      zoom: target,
      around: map.unproject([clientX - rect.left, clientY - rect.top]),
      duration: 0,
    });
  };

  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey || !enabled()) return;
    event.preventDefault();
    let delta = event.deltaY;
    if (event.deltaMode === 1) delta *= 40; // DOM_DELTA_LINE (Firefox)
    if (!delta) return;
    // MapLibre's trackpad curve: small deltas give small, smooth steps; a
    // mouse notch (≈100) gives about half a zoom level.
    const scale = 2 / (1 + Math.exp(-Math.abs(delta) / 100));
    const step = Math.log2(scale) * (delta < 0 ? 1 : -1);
    zoomAround(map.getZoom() + step, event.clientX, event.clientY);
  };

  let pinch: { distance: number; zoom: number } | null = null;
  const spread = (touches: TouchList) =>
    Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);

  const onTouchMove = (event: TouchEvent) => {
    if (!pinch || event.touches.length !== 2 || !enabled()) return;
    event.preventDefault();
    const [a, b] = [event.touches[0], event.touches[1]];
    zoomAround(
      pinch.zoom + Math.log2(spread(event.touches) / pinch.distance),
      (a.clientX + b.clientX) / 2,
      (a.clientY + b.clientY) / 2,
    );
  };
  // The blocking (non-passive) touchmove listener exists only while two
  // fingers are down (2026-12-08). Attached for good, it made Safari wait for
  // the main thread on every one-finger scroll that started on the map — the
  // Lage map is nearly a phone screen wide, and the page stuttered there.
  let blocking = false;
  const stopBlocking = () => {
    if (!blocking) return;
    blocking = false;
    element.removeEventListener("touchmove", onTouchMove);
  };
  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 2 || !enabled()) { pinch = null; stopBlocking(); return; }
    pinch = { distance: spread(event.touches) || 1, zoom: map.getZoom() };
    if (!blocking) {
      blocking = true;
      element.addEventListener("touchmove", onTouchMove, { passive: false });
    }
  };
  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length < 2) { pinch = null; stopBlocking(); }
  };

  element.addEventListener("wheel", onWheel, { passive: false });
  if (options.touch) {
    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchend", onTouchEnd, { passive: true });
    element.addEventListener("touchcancel", onTouchEnd, { passive: true });
  }
  return () => {
    element.removeEventListener("wheel", onWheel);
    element.removeEventListener("touchstart", onTouchStart);
    element.removeEventListener("touchend", onTouchEnd);
    element.removeEventListener("touchcancel", onTouchEnd);
    stopBlocking();
  };
}
