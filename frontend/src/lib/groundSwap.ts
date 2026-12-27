import type { Map as MapLibreMap } from "maplibre-gl";
import { cameraEase } from "./straightZoom";
import "./groundSwap.css";

/** The new ground's circle grows over the old one in this time. */
export const GROUND_REVEAL_MS = 800;
/** A ground that never finishes loading (offline, a dead tile) is shown anyway. */
const MAX_WAIT_MS = 8_000;
/** Right after the change no tile is asked for yet, so "all loaded" would
 *  hold at once: the check waits for a request or this long. */
const MIN_WAIT_MS = 250;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Run = { overlay: HTMLDivElement; stop: () => void };
const runs = new WeakMap<MapLibreMap, Run>();

/** A still of the map as it is drawn now, laid over the map's canvas and
 *  under its DOM markers. Called inside "render", while WebGL's picture is
 *  still there. */
function freeze(map: MapLibreMap): HTMLDivElement | null {
  const source = map.getCanvas();
  if (!source.width || !source.height) return null;
  const still = document.createElement("canvas");
  still.width = source.width;
  still.height = source.height;
  const context = still.getContext("2d");
  if (!context) return null;
  try {
    context.drawImage(source, 0, 0);
  } catch {
    return null;
  }
  const overlay = document.createElement("div");
  overlay.className = "swd-ground-swap";
  overlay.setAttribute("aria-hidden", "true");
  overlay.append(still);
  source.after(overlay);
  return overlay;
}

/**
 * Switching Gelände, Karte or Satellit (2026-12-27, Variante C "Aufziehen
 * aus dem Knopf"): the old ground stays on screen as a still while the new
 * one loads underneath, the chosen button pulses softly, and once every tile
 * is there the new ground grows as a circle out of that button over the old
 * one. Nothing blank or half-built is ever seen. Used by /map and the spot
 * page's map.
 *
 * `apply` changes the map (style, layers, projection). `origin` is where the
 * circle grows from, `pulse` what pulses while it loads; both are looked up
 * after React has drawn the new choice.
 */
export function swapGround(
  map: MapLibreMap,
  apply: () => void,
  { origin, pulse }: { origin: () => Element | null; pulse: () => Element | null },
) {
  if (reducedMotion()) {
    apply();
    return;
  }
  const running = runs.get(map);
  if (running) {
    // Switched again while loading: the old picture stays, the wait restarts.
    running.stop();
    start(running.overlay);
    return;
  }
  map.once("render", () => {
    const overlay = freeze(map);
    if (overlay) start(overlay);
    else apply();
  });
  map.triggerRepaint();

  function start(overlay: HTMLDivElement) {
    let stopped = false;
    let timer = 0;
    let frame = 0;
    let pulsed: Element | null = null;
    overlay.style.removeProperty("mask-image");
    overlay.style.removeProperty("-webkit-mask-image");
    const unpulse = () => { pulsed?.removeAttribute("data-ground-loading"); pulsed = null; };
    // "idle" never comes on /map while the wind particles draw every frame,
    // so each frame asks whether the style and every tile are in.
    let asked = false;
    const begun = performance.now();
    const onLoading = () => { asked = true; };
    const onIdle = () => {
      if (!asked && performance.now() - begun < MIN_WAIT_MS) return;
      if (map.isStyleLoaded() && map.areTilesLoaded()) reveal();
    };
    const stop = () => {
      stopped = true;
      map.off("render", onIdle);
      map.off("idle", onIdle);
      map.off("dataloading", onLoading);
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      unpulse();
    };
    runs.set(map, { overlay, stop });
    apply();
    frame = requestAnimationFrame(() => {
      pulsed = pulse();
      pulsed?.setAttribute("data-ground-loading", "");
    });
    map.on("dataloading", onLoading);
    map.on("render", onIdle);
    map.on("idle", onIdle);
    timer = window.setTimeout(reveal, MAX_WAIT_MS);

    function reveal() {
      if (stopped) return;
      map.off("render", onIdle);
      map.off("idle", onIdle);
      map.off("dataloading", onLoading);
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      unpulse();
      const box = overlay.getBoundingClientRect();
      const from = origin()?.getBoundingClientRect();
      const x = from && from.width ? from.left + from.width / 2 - box.left : box.width - 40;
      const y = from && from.height ? from.top + from.height / 2 - box.top : box.height - 40;
      const far = Math.max(Math.hypot(x, y), Math.hypot(box.width - x, y), Math.hypot(x, box.height - y), Math.hypot(box.width - x, box.height - y));
      const started = performance.now();
      const step = (now: number) => {
        if (stopped) return;
        const k = cameraEase(Math.min(1, (now - started) / GROUND_REVEAL_MS));
        const radius = far * k;
        const mask = `radial-gradient(circle at ${x}px ${y}px, transparent ${radius}px, #000 ${radius + 1}px)`;
        overlay.style.setProperty("mask-image", mask);
        overlay.style.setProperty("-webkit-mask-image", mask);
        if (k < 1) {
          frame = requestAnimationFrame(step);
          return;
        }
        overlay.remove();
        if (runs.get(map)?.overlay === overlay) runs.delete(map);
      };
      frame = requestAnimationFrame(step);
    }
  }
}

/** Drops a running switch at once, e.g. when the map goes away. */
export function cancelGroundSwap(map: MapLibreMap) {
  const running = runs.get(map);
  if (!running) return;
  running.stop();
  running.overlay.remove();
  runs.delete(map);
}
