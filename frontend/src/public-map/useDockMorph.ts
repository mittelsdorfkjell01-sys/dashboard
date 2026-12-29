import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { playDockMorph, snapshotDock, type DockSnapshot } from "./dockMorph";
import { reducedMotion } from "./mapHelpers";

/**
 * The island docks onto the forecast strip on Wind/Wellen and drops back to
 * the bottom as the pill on Spots (2026-12-22). Between Spots and the weather
 * the strip morphs out of the pill and back (M1, 2026-12-25, dockMorph);
 * otherwise the island slides with the strip as it grows. Split out of
 * PublicMap.tsx on 2026-12-29 (option 43).
 */
export function useDockMorph(rootRef: RefObject<HTMLElement | null>, docked: boolean, changes: readonly unknown[]) {
  const dockRef = useRef<HTMLDivElement>(null);
  const dockSnapshot = useRef<DockSnapshot | null>(null);
  const stopMorph = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    stopMorph.current();
    stopMorph.current = () => {};
    const now = snapshotDock(dock, docked);
    const before = dockSnapshot.current;
    dockSnapshot.current = now;
    if (!before || !now || reducedMotion()) return;
    stopMorph.current = playDockMorph(dock, before, now);
    // `changes`: what else resizes the dock (mode, forecast, selection).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docked, ...changes]);
  // The dock's height, for the sources line on a phone, which sits above the time strip there (public-map.css).
  useEffect(() => {
    const dock = dockRef.current, root = rootRef.current;
    if (!dock || !root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => root.style.setProperty("--pm-dock-h", `${Math.round(dock.getBoundingClientRect().height)}px`));
    observer.observe(dock);
    return () => observer.disconnect();
  }, [rootRef]);
  useEffect(() => {
    const remember = () => { if (dockRef.current) dockSnapshot.current = snapshotDock(dockRef.current, dockSnapshot.current?.docked ?? false); };
    window.addEventListener("resize", remember);
    return () => { window.removeEventListener("resize", remember); stopMorph.current(); };
  }, []);
  return dockRef;
}
