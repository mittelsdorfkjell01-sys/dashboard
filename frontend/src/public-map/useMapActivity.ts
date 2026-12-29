import { useEffect, type MutableRefObject, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { WeatherLayers } from "./useMapInstance";

/** A minute without input halves the streaks' rate (option 11). */
export const IDLE_AFTER_MS = 60_000;
const INPUT_EVENTS = ["pointerdown", "pointermove", "wheel", "keydown", "touchstart"] as const;

/**
 * The map rests when nobody looks (option 11, 2026-12-29): after a minute
 * without input on the map or its controls the streaks run at half the rate
 * (~30 fps), the next input brings the full rate back; while the map is out
 * of sight (scrolled away inside a page, hidden) they stop altogether. The
 * state shows on the map (`data-idle`, `data-offscreen`) for tests.
 */
export function useMapActivity(map: MapLibreMap | null, rootRef: RefObject<HTMLElement | null>, groundRef: RefObject<HTMLDivElement | null>, layersRef: MutableRefObject<WeatherLayers>) {
  useEffect(() => {
    const root = rootRef.current, ground = groundRef.current;
    if (!map || !root || !ground) return;
    // The particles of now, also after a lost context rebuilt them.
    const particles = () => layersRef.current.particles;
    let timer = 0;
    let idle = false;
    const setIdle = (next: boolean) => {
      if (next === idle) return;
      idle = next;
      particles()?.setIdle(next);
      if (next) ground.dataset.idle = "true"; else delete ground.dataset.idle;
    };
    const rest = () => { timer = 0; setIdle(true); };
    const onInput = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(rest, IDLE_AFTER_MS);
    };
    for (const type of INPUT_EVENTS) root.addEventListener(type, onInput, { capture: true, passive: true });
    onInput();
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(([entry]) => {
        const onScreen = entry ? entry.isIntersecting : true;
        particles()?.setOnScreen(onScreen);
        if (onScreen) delete ground.dataset.offscreen; else ground.dataset.offscreen = "true";
      });
      observer.observe(ground);
    }
    return () => {
      window.clearTimeout(timer);
      for (const type of INPUT_EVENTS) root.removeEventListener(type, onInput, { capture: true });
      observer?.disconnect();
      particles()?.setIdle(false);
      particles()?.setOnScreen(true);
    };
  }, [map, rootRef, groundRef, layersRef]);
}
