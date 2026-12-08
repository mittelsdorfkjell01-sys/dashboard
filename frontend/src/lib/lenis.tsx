// The website's single smooth-scroll layer (System A).
//
// One Lenis instance, one requestAnimationFrame loop, provided to the tree via
// context and exposed as a module singleton (`getLenis`) for non-React callers
// (ScrollManager, OverlayPanel, the Fragen anchors). Lenis only ever smooths the
// main window scroll; inner scrollables (Leaflet maps, modals, overflow panels)
// opt out with `data-lenis-prevent` so their native wheel/touch keeps working.
//
// The page-replacement transition ("System B") this layer once sat beside is
// gone; nothing else drives or reads Lenis's progress.

import Lenis from "lenis";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

// Module singleton so non-React code (route scroll reset, transition trigger)
// can reach the one instance without prop-drilling or context.
let _lenis: Lenis | null = null;
export const getLenis = (): Lenis | null => _lenis;

const LenisContext = createContext<Lenis | null>(null);
export const useLenis = (): Lenis | null => useContext(LenisContext);

export const prefersReducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function LenisProvider({ children }: { children: ReactNode }) {
  const [lenis, setLenis] = useState<Lenis | null>(null);

  useEffect(() => {
    // Reduced motion: no smoothing at all — the browser's native scroll stays
    // fully in charge. Navigation/anchors work
    // via the ScrollManager's native fallback.
    const nativeTouch = window.matchMedia("(pointer: coarse) and (hover: none)").matches;
    if (prefersReducedMotion() || nativeTouch) return;

    const instance = new Lenis({
      // 1.1 s: calm, high-end momentum (not floaty, not abrupt). Review F11
      // shortened it to 0.8 s on 2026-12-05; reverted on 2026-12-06 at the
      // owner's request — the slower glide is the intended feel.
      duration: 1.1,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)), // expo-out
      smoothWheel: true, // desktop wheel/trackpad smoothing
      // Touch: keep the OS's native momentum. syncTouch on iOS/Android tends to
      // feel laggy and fights the rubber-band, so we leave touch native.
      syncTouch: false,
      touchMultiplier: 1.1,
      wheelMultiplier: 1,
    });
    _lenis = instance;
    setLenis(instance);

    // The single rAF loop that drives Lenis. Nothing else in the app runs its
    // own scroll rAF loop — subscribers use `lenis.on("scroll", …)` instead.
    // It keeps running while idle on purpose: `instance.raf` returns early when
    // nothing animates, and a loop paused on idle would leave programmatic
    // `scrollTo` calls (ScrollManager, OverlayPanel) with nobody to drive them.
    let raf = 0;
    const loop = (time: number) => {
      instance.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // Lenis re-measures the page on its own, but debounced (~250ms). Every
    // route is a lazily loaded chunk, so right after a page swaps its one-
    // viewport loading shell for content, Lenis still clamps against the old
    // height: a wheel turn in that window was swallowed and the page did not
    // move. Re-measure on the frame the height changes instead.
    let measure = 0;
    const observer = new ResizeObserver(() => {
      if (measure) return;
      measure = requestAnimationFrame(() => {
        measure = 0;
        instance.resize();
      });
    });
    observer.observe(document.documentElement);

    return () => {
      observer.disconnect();
      if (measure) cancelAnimationFrame(measure);
      cancelAnimationFrame(raf);
      instance.destroy();
      if (_lenis === instance) _lenis = null;
      setLenis(null);
    };
  }, []);

  return <LenisContext.Provider value={lenis}>{children}</LenisContext.Provider>;
}
