import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * The map's start, in three User Timing marks (option 12, 2026-12-29): the
 * ground's first tiles on screen, the spots drawn, the first weather frame
 * (streaks or arrows). docs/map-performance.md#startbudget holds the targets
 * and what was measured; e2e/map-startup.spec.ts reads them.
 */
/** `poster` is set by the boot picture in index.html, before the app (mapPoster.ts). */
export const START_MARK = { poster: "swd:map-poster", ground: "swd:map-ground", spots: "swd:map-spots", weather: "swd:map-weather" } as const;

const done = new Set<string>();
/** Called every frame by the layers: after the first time it costs a set lookup. */
export function markOnce(name: string) {
  if (done.has(name)) return;
  done.add(name);
  if (typeof performance === "undefined") return;
  // Also on the window: a test's fake clock can stand in for `performance`
  // without keeping its marks.
  if (typeof window !== "undefined") {
    const store = window as unknown as { __swdStart?: Record<string, number> };
    (store.__swdStart ??= {})[name] = performance.now();
  }
  if (typeof performance.mark === "function" && !performance.getEntriesByName(name, "mark").length) performance.mark(name);
}

/** Marks the spots once they are in the map's source and the next frame drew them. */
export function markSpotsDrawn(map: MapLibreMap, count: number) {
  if (!count || !map.getSource("swd-spots")) return;
  map.once("render", () => markOnce(START_MARK.spots));
}
