import { useEffect, useLayoutEffect, type RefObject } from "react";

/**
 * How the map sits in its page (split out of PublicMap.tsx on 2026-12-29,
 * option 43). Embedded, the wheel keeps scrolling the page through Lenis (an
 * opted-out map stalled the page's glide as soon as it slid under the
 * pointer, 2026-12-12); only Ctrl/⌘ + wheel belongs to the map: Lenis already
 * skips Ctrl, and this flag makes it skip ⌘ too, so a zoom never scrolls the
 * page as well. Full screen, the map never scrolls, so it keeps no scrollbar
 * gutter: the site's `scrollbar-gutter: stable` left an empty grey strip on
 * the right in Firefox on Windows (2026-12-26).
 */
export function usePageFrame(rootRef: RefObject<HTMLElement | null>, embedded: boolean) {
  useEffect(() => {
    const root = rootRef.current;
    if (!embedded || !root) return;
    const claim = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        (event as WheelEvent & { lenisStopPropagation?: boolean }).lenisStopPropagation = true;
      }
    };
    root.addEventListener("wheel", claim, { capture: true, passive: true });
    return () => root.removeEventListener("wheel", claim, { capture: true });
  }, [embedded, rootRef]);
  useLayoutEffect(() => {
    if (embedded) return;
    const root = document.documentElement;
    root.dataset.fullscreenMap = "";
    return () => { delete root.dataset.fullscreenMap; };
  }, [embedded]);
}
