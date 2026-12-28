// Keeps normal navigation working under Lenis (System A). Mounted once inside
// the router. On a route change it resets to the top; a `#hash` link animates to
// the target through Lenis (or native scroll under reduced motion). This is the
// single place that owns programmatic scrolling, so there are no competing
// scrollTo calls fighting Lenis.

import { useEffect, useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { getLenis } from "../lib/lenis";
import { flushHistoryEntries, historyEntryId, readHistoryEntry, writeHistoryEntry } from "../lib/historyEntry";

let pendingSpotTabScroll: number | null = null;

// The browser's own restoration jumps before React has rendered the page it
// returns to, and then fights Lenis; this component restores instead.
if (typeof window !== "undefined" && "scrollRestoration" in window.history) {
  window.history.scrollRestoration = "manual";
}

/** How long a return keeps waiting for its page to grow tall enough. */
const RESTORE_TIMEOUT_MS = 4000;
/** Once reached, the position is held until the height stops changing. */
const RESTORE_SETTLE_MS = 600;

/**
 * Scroll to `target` once the page is tall enough to hold it, and hold it
 * there while the page settles. A page the visitor returns to reloads its
 * lists and images, so right after the step back it is often still shorter
 * than the spot the visitor left — one immediate scrollTo landed on a
 * clamped, wrong position (2026-12-10: "die Landingpage soll den letzten
 * Stand haben"). Reaching the target once is not enough either: a list that
 * swaps its placeholder for the real cards shrinks for a moment, the browser
 * clamps, and the page grows back without the position. Stops as soon as the
 * visitor scrolls, taps or types themselves.
 */
function restoreWhenReady(target: number): () => void {
  // Nothing remembered (a first load also counts as a step in history):
  // start at the top once and hold nothing, so the page's own scrolling —
  // an anchor, a search panel — is not pulled back.
  if (target <= 0) {
    const lenis = getLenis();
    if (lenis) lenis.scrollTo(0, { immediate: true });
    else window.scrollTo(0, 0);
    return () => {};
  }
  let done = false;
  let observer: ResizeObserver | null = null;
  let timeout = 0;
  let poll = 0;
  let lastHeight = -1;
  let stableSince = 0;
  const jump = (y: number) => {
    const lenis = getLenis();
    if (lenis) {
      lenis.resize();
      lenis.scrollTo(y, { immediate: true, force: true });
    } else {
      window.scrollTo(0, y);
    }
  };
  const stop = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    window.clearTimeout(timeout);
    window.clearInterval(poll);
    for (const type of ["wheel", "touchstart", "keydown", "pointerdown"] as const) {
      window.removeEventListener(type, stop, true);
    }
  };
  const attempt = () => {
    if (done) return;
    const height = document.documentElement.scrollHeight;
    const max = height - window.innerHeight;
    const want = Math.min(target, Math.max(0, max));
    if (Math.abs(window.scrollY - want) > 2) jump(want);
    const now = performance.now();
    if (height !== lastHeight) {
      lastHeight = height;
      stableSince = now;
    }
    if (max >= target && now - stableSince >= RESTORE_SETTLE_MS) stop();
  };
  attempt();
  if ("ResizeObserver" in window) {
    observer = new ResizeObserver(attempt);
    observer.observe(document.body);
  }
  poll = window.setInterval(attempt, 100);
  timeout = window.setTimeout(stop, RESTORE_TIMEOUT_MS);
  for (const type of ["wheel", "touchstart", "keydown", "pointerdown"] as const) {
    window.addEventListener(type, stop, { capture: true, passive: true });
  }
  return stop;
}

export default function ScrollManager() {
  const location = useLocation();
  const { pathname, hash, key, state } = location;
  const navigationType = useNavigationType();
  // The page the last run saw. A change of the query only (a switch that
  // writes its state into the link: Wind/Welle, the Windmonate windows, the
  // results view) is the same page — it keeps its scroll position.
  const lastPathname = useRef(pathname);
  const entryId = historyEntryId(location);
  const entryRef = useRef(entryId);

  // The position of the page on screen. Reading scrollY when the route
  // changes is too late: by then the next page has replaced this one and a
  // shorter page has already clamped it. So the scroll listener keeps the
  // last value in a ref — a number, nothing else, while the visitor scrolls
  // (2026-12-10: writing the entry store, and with it sessionStorage, during
  // the scroll cost main-thread time on phones) — and the entry is written
  // once, when it is left: on a route change and when the tab is hidden.
  const lastScrollY = useRef(typeof window === "undefined" ? 0 : window.scrollY);
  useLayoutEffect(() => {
    entryRef.current = entryId;
    const leaving = entryId;
    // A page that opens at the top fires no scroll event: take its position
    // once the frame is laid out, so the ref never carries the last page's.
    let measured = false;
    const frame = window.requestAnimationFrame(() => {
      measured = true;
      lastScrollY.current = window.scrollY;
    });
    return () => {
      window.cancelAnimationFrame(frame);
      // Left within its first frame: nothing reliable to keep for it.
      if (measured) writeHistoryEntry(leaving, "scrollY", Math.round(lastScrollY.current));
    };
  }, [entryId]);
  useEffect(() => {
    const onScroll = () => { lastScrollY.current = window.scrollY; };
    // The scroll event comes a frame late: a scroll just before a tap (a
    // smooth-scroll settling back) had not reached the ref when the tap's
    // navigation left the page, so the page was kept at a stale position
    // (2026-12-27, e2e back-scroll flake). At the tap the old page is still
    // on screen, so its position is read right there.
    const onAct = () => { lastScrollY.current = window.scrollY; };
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      writeHistoryEntry(entryRef.current, "scrollY", Math.round(lastScrollY.current));
      flushHistoryEntries();
    };
    const onPageHide = () => {
      writeHistoryEntry(entryRef.current, "scrollY", Math.round(lastScrollY.current));
      flushHistoryEntries();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    for (const type of ["click", "keydown"] as const) window.addEventListener(type, onAct, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("scroll", onScroll);
      for (const type of ["click", "keydown"] as const) window.removeEventListener(type, onAct, { capture: true });
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useLayoutEffect(() => {
    const lenis = getLenis();
    const samePage = lastPathname.current === pathname;
    lastPathname.current = pathname;

    // Spot-detail tabs are two real routes, but visually they are one page.
    // Keep the target across canonical replace navigations and repeat the
    // restoration while the destination swaps its loading shell for content.
    // Only on the switch itself: a later step back onto that entry still
    // carries the value, but returns to where the visitor last was instead.
    const startsSpotTabNavigation = navigationType !== "POP" && typeof state?.preserveScroll === "number";
    if (startsSpotTabNavigation) {
      pendingSpotTabScroll = state.preserveScroll;
    }
    if (pendingSpotTabScroll !== null && pathname.startsWith("/spot/")) {
      const target = pendingSpotTabScroll;
      const timers: number[] = [];
      const restore = () => {
        if (document.documentElement.scrollHeight - window.innerHeight < target) return;
        if (lenis) {
          lenis.resize();
          lenis.scrollTo(target, { immediate: true, force: true });
        } else {
          window.scrollTo(0, target);
        }
      };

      restore();
      timers.push(window.setTimeout(restore, 100));
      timers.push(window.setTimeout(() => {
        restore();
        // The spot loader performs a canonical replace after the initial tab
        // push. Keep the value through the push and consume it on that replace.
        if (!startsSpotTabNavigation) pendingSpotTabScroll = null;
      }, 300));
      return () => timers.forEach((timer) => window.clearTimeout(timer));
    }

    if (!pathname.startsWith("/spot/")) pendingSpotTabScroll = null;

    if (hash) {
      const el = document.querySelector(hash);
      if (!el) {
        // The target page is a lazily loaded chunk: on a cross-page jump (the
        // burger menu's search lands on a section of a legal page) the anchor
        // is not in the DOM yet. Start at the top and retry for a moment
        // instead of dropping the jump.
        if (lenis) lenis.scrollTo(0, { immediate: true });
        else window.scrollTo(0, 0);
        const timers = [120, 300, 700].map((delay) =>
          window.setTimeout(() => {
            const late = document.querySelector(hash) as HTMLElement | null;
            if (!late || late.dataset.scrolledTo === key) return;
            late.dataset.scrolledTo = key;
            const current = getLenis();
            if (current) {
              current.resize();
              current.scrollTo(late, { offset: -80 });
            } else {
              late.scrollIntoView({ behavior: "smooth" });
            }
          }, delay),
        );
        return () => timers.forEach((timer) => window.clearTimeout(timer));
      }
      if (el) {
        if (lenis) {
          // Re-measure before jumping. Lenis caches the document height, and
          // every route here is a lazily loaded chunk: the page grows after
          // that measurement, so the cached limit is still the one from the
          // loading shell. Lenis clamps the target against it, and the FIRST
          // in-page jump on a freshly opened page silently does nothing —
          // only once something else has scrolled (which refreshes the cache)
          // do the section links start working.
          lenis.resize();
          lenis.scrollTo(el as HTMLElement, { offset: -80 });
        } else {
          (el as HTMLElement).scrollIntoView({ behavior: "smooth" });
        }
        return;
      }
    }

    // Same page, new query: stay where the visitor is (2026-11-25, "die Seite
    // soll nicht neu laden, sondern am gleichen Punkt weitermachen").
    if (samePage && navigationType !== "POP") return;

    // A step back or forward returns to where that page was left.
    if (navigationType === "POP") {
      const target = readHistoryEntry<number>(entryId, "scrollY") ?? 0;
      return restoreWhenReady(target);
    }
    if (lenis) lenis.scrollTo(0, { immediate: true });
    else window.scrollTo(0, 0);
  }, [pathname, hash, key, navigationType, state, entryId]);

  return null;
}
