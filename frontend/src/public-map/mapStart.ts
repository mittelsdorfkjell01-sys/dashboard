/**
 * Where /map opens without a shared camera, computed before anything loads
 * (2026-12-31, "Handy kalt unter 1 Sekunde"): the boot picture in app.html
 * paints exactly this view from the HTML, so the map must not move away
 * from it once the spots arrive. Until 2026-12-30 the map fitted itself to
 * the European spots when they came (about 1.6 s on a phone) and jumped.
 *
 * The frame is the box around every European spot on 2026-12-31 (lon
 * −16.8…27.8, lat 27.8…58.6), rounded outwards: the same view as before,
 * fixed. A spot added outside it is one pinch away.
 *
 * The inline script in frontend/index.html computes the same camera; its
 * copy is held to this one by mapStart.test.ts.
 */
export const OVERVIEW_FRAME = { west: -17.5, south: 27.5, east: 28.5, north: 59 } as const;
/** Closest the overview opens (canvas zoom; shared zoom 6, mapTuning.overviewMaxZoom). */
const MAX_CANVAS_ZOOM = 5;
const MIN_CANVAS_ZOOM = 1.5;

const mercatorX = (lon: number) => (lon + 180) / 360;
const mercatorY = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
const longitude = (x: number) => x * 360 - 180;
const latitude = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

/** Same padding as the overview had (mapHelpers.overviewPadding). */
export function overviewPaddingFor(width: number, height: number) {
  const side = Math.min(48, width * 0.1), top = Math.min(96, height * 0.15), bottom = Math.min(120, height * 0.18);
  return { top, bottom, left: side, right: side };
}

/** The start camera for a map of this size: centre [lon, lat] and canvas zoom. */
export function overviewCamera(width: number, height: number): { center: [number, number]; zoom: number } {
  const pad = overviewPaddingFor(width, height);
  const x0 = mercatorX(OVERVIEW_FRAME.west), x1 = mercatorX(OVERVIEW_FRAME.east);
  const y0 = mercatorY(OVERVIEW_FRAME.north), y1 = mercatorY(OVERVIEW_FRAME.south);
  const fit = Math.min((width - pad.left - pad.right) / ((x1 - x0) * 512), (height - pad.top - pad.bottom) / ((y1 - y0) * 512));
  const zoom = Math.max(MIN_CANVAS_ZOOM, Math.min(MAX_CANVAS_ZOOM, Math.log2(fit)));
  const world = 512 * 2 ** zoom;
  // The frame's centre sits in the middle of the padded area.
  const cx = (x0 + x1) / 2 - (pad.left - pad.right) / 2 / world;
  const cy = (y0 + y1) / 2 - (pad.top - pad.bottom) / 2 / world;
  return { center: [round(longitude(cx)), round(latitude(cy))], zoom: round(zoom) };
}

const round = (value: number) => Math.round(value * 1e5) / 1e5;
