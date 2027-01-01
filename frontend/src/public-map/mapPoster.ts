import type { Map as MapLibreMap } from "maplibre-gl";
import { groundLayer } from "../lib/mapCore";

/**
 * The boot picture of /map (2026-12-31, "Handy kalt unter 1 Sekunde"): the
 * inline script in frontend/index.html paints the satellite tiles of the
 * start view before the app has loaded (mark `swd:map-poster`). The map
 * takes over beneath it: while it boots its own ground is see-through (the
 * `sat:land` background and the container), so its imagery tiles, spots and
 * names draw over the same picture. Once its first view is complete the
 * map is opaque again and the picture goes. Anything that would make the
 * picture wrong — a move, another ground, a different size — takes it away
 * at once.
 */
interface Poster {
  el: HTMLElement;
  camera: { center: [number, number]; zoom: number };
  width: number;
  height: number;
}

declare global {
  interface Window { __SWD_MAP_POSTER__?: Poster }
}

const BOOT_CLASS = "swd-map-boot";
/** The picture is Satellit: its opaque floor is what has to let it through. */
const FLOOR = groundLayer("satellite", "land");
/** MapLibre fades raster tiles in for 300 ms: the floor returns after that. */
const RASTER_FADE_MS = 400;
/** A picture is never left standing, whatever the network does. */
const GIVE_UP_MS = 20_000;

export function bootPoster(): Poster | null {
  const poster = typeof window === "undefined" ? undefined : window.__SWD_MAP_POSTER__;
  return poster?.el.isConnected ? poster : null;
}

export function releasePoster() {
  const poster = bootPoster();
  document.documentElement.classList.remove(BOOT_CLASS);
  if (typeof window !== "undefined") delete window.__SWD_MAP_POSTER__;
  poster?.el.remove();
}

const sameCamera = (poster: Poster, map: MapLibreMap) => {
  const center = map.getCenter();
  const canvas = map.getContainer();
  return Math.abs(center.lng - poster.camera.center[0]) < 1e-4
    && Math.abs(center.lat - poster.camera.center[1]) < 1e-4
    && Math.abs(map.getZoom() - poster.camera.zoom) < 1e-3
    && Math.abs(canvas.clientWidth - poster.width) < 1 && Math.abs(canvas.clientHeight - poster.height) < 1;
};

let ending: (() => void) | null = null;
/** Another ground or view than the picture's: the picture goes now. */
export function endPosterBoot() { ending?.(); }

/** Keeps the map see-through over the picture until its first view is complete. */
export function adoptPoster(map: MapLibreMap): () => void {
  const poster = bootPoster();
  if (!poster) return () => undefined;
  if (!sameCamera(poster, map)) { releasePoster(); return () => undefined; }
  let done = false;
  // At once, not with the style's 300 ms paint transition: faded from 1 the
  // floor showed dark over the picture first (measured 2026-12-31).
  const clearFloor = () => {
    if (done || !map.getLayer(FLOOR) || map.getPaintProperty(FLOOR, "background-opacity") === 0) return;
    map.setPaintProperty(FLOOR, "background-opacity-transition", { duration: 0, delay: 0 });
    map.setPaintProperty(FLOOR, "background-opacity", 0);
  };
  const finish = (wait = 0) => {
    if (done) return;
    done = true;
    ending = null;
    window.clearTimeout(giveUp);
    map.off("styledata", clearFloor);
    map.off("movestart", moved);
    window.setTimeout(() => {
      if (map.getLayer(FLOOR)) map.setPaintProperty(FLOOR, "background-opacity", 1);
      releasePoster();
    }, wait);
  };
  const moved = (event: { originalEvent?: Event }) => { if (event.originalEvent) finish(); };
  const giveUp = window.setTimeout(() => finish(), GIVE_UP_MS);
  // A style given as an object loads inside the constructor: the floor is
  // there already and would draw over the picture before any event.
  clearFloor();
  map.on("styledata", clearFloor);
  map.on("movestart", moved);
  map.once("load", () => finish(RASTER_FADE_MS));
  ending = () => finish();
  return () => finish();
}
