// The stay in the "Wann?" calendars (chosen 2026-12-02, "Z1 / A1"): one
// continuous band from arrival to departure, both ends filled circles. When a
// departure is picked, the band runs from arrival to departure day after day
// (250 ms in all) and the departure fills as the band arrives; the guided
// search then holds a moment before it opens "Welche Sportart?".

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import { t } from "i18next";

/** The band's whole run, spread evenly over the days of the stay. */
export const RANGE_GROW_MS = 250;
/** How long the finished band and its day count stay readable before the
 *  search moves on. */
export const RANGE_HOLD_MS = 350;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Delay before the guided search opens the sport step after a complete stay. */
export function rangeAdvanceDelay(): number {
  return prefersReducedMotion() ? 300 : RANGE_GROW_MS + RANGE_HOLD_MS;
}

/**
 * Opens the next step of the guided search once the band has run and held.
 * A new pick, or leaving the step by hand, cancels the pending move; so does
 * unmounting the search.
 */
export function useAdvanceAfterBand(): { schedule: (next: () => void) => void; cancel: () => void } {
  const timer = useRef<number | null>(null);
  // Stable across renders, so effects can depend on it.
  const api = useMemo(() => {
    const cancel = () => {
      if (timer.current != null) window.clearTimeout(timer.current);
      timer.current = null;
    };
    const schedule = (next: () => void) => {
      cancel();
      timer.current = window.setTimeout(() => { timer.current = null; next(); }, rangeAdvanceDelay());
    };
    return { schedule, cancel };
  }, []);
  useEffect(() => api.cancel, [api]);
  return api;
}

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Days of the stay counting both ends (4.–7. = 4). */
export function stayLength(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from) + 1;
}

/**
 * True for one run right after the departure is picked: not when a calendar
 * opens with a stay already chosen, and not when the month is paged.
 */
export function useRangeGrow(from?: string, to?: string, skip?: { current: boolean }): boolean {
  const previous = useRef(to);
  const [growing, setGrowing] = useState(false);
  useEffect(() => {
    const was = previous.current;
    previous.current = to;
    if (!to || !from || to === was) return;
    // A stay drawn by dragging is already on screen: no second run.
    if (skip?.current) { skip.current = false; return; }
    setGrowing(true);
    const timer = window.setTimeout(() => setGrowing(false), RANGE_GROW_MS + 200);
    return () => window.clearTimeout(timer);
  }, [from, to, skip]);
  return growing;
}

/** The two days in calendar order. */
export function ordered(a: string, b: string): [string, string] {
  return a <= b ? [a, b] : [b, a];
}

type DayPointer = { clientX: number; clientY: number };

function dayAt(point: DayPointer): string | null {
  const hit = document.elementFromPoint(point.clientX, point.clientY);
  const button = hit?.closest<HTMLButtonElement>("button[data-iso]");
  return button && !button.disabled ? button.dataset.iso ?? null : null;
}

/**
 * Choosing a stay by pointer, for both calendars, the same for finger and
 * mouse: tap or click the arrival, then the departure (the band then runs and
 * the count climbs with it); or press on the arrival, keep the finger or the
 * mouse button down, slide across the days (band and count follow live) and
 * let go on the departure. Merely moving the mouse draws nothing. Keyboard
 * choice stays on the day buttons' own click (detail 0).
 *
 * `commit(from, to?)` sets the value; `preview` is the day a held pointer is
 * on while the departure is still open.
 */
export function useRangeDrag({
  from, to, commit,
}: {
  from?: string;
  to?: string;
  commit: (from: string, to?: string) => void;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const press = useRef<{ anchor: string; down: string; startedNew: boolean; moved: boolean } | null>(null);
  /** Set when a drag commits, so the band does not run a second time. */
  const drawn = useRef(false);

  /** Ends a press: a drag sets the stay it reached, a tap sets the departure. */
  const release = (end: string | null) => {
    const held = press.current;
    press.current = null;
    if (!held) return;
    setPreview(null);
    if (held.moved && end && end !== held.anchor) {
      drawn.current = true;
      commit(...ordered(held.anchor, end));
    } else if (!held.moved && !held.startedNew && end) {
      commit(...ordered(held.anchor, end));
    }
  };

  // A press that starts on a day belongs to the calendar alone: its events do
  // not reach the search sheet, whose swipe-down-to-close would otherwise take
  // over as soon as the finger moves down into the next week (2026-12-02).
  const handlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const iso = dayAt(event);
      if (!iso) return;
      event.stopPropagation();
      const startedNew = !from || !!to;
      if (startedNew) commit(iso);
      press.current = { anchor: startedNew ? iso : from!, down: iso, startedNew, moved: false };
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* not supported */ }
    },
    // Only a held finger or a held mouse button draws the band live; a plain
    // tap or click on the departure lets the band run instead.
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const held = press.current;
      if (!held) return;
      event.stopPropagation();
      // The button is up although no release arrived (it went elsewhere):
      // stop following, keep what was drawn.
      if (event.pointerType === "mouse" && event.buttons === 0) { release(preview); return; }
      const iso = dayAt(event);
      if (!iso) return;
      if (iso !== held.down) held.moved = true;
      if (held.moved) setPreview((current) => (current === iso ? current : iso));
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      if (!press.current) return;
      event.stopPropagation();
      release(dayAt(event) ?? preview);
    },
    onPointerCancel: () => { press.current = null; setPreview(null); },
    onLostPointerCapture: () => { if (press.current) release(preview); },
  };

  // The band and count show the stay as it would be if the pointer let go here.
  let shown: { from?: string; to?: string; previewing: boolean } = { from, to, previewing: false };
  if (from && !to && preview) {
    const [a, b] = ordered(from, preview);
    shown = { from: a, to: b, previewing: true };
  }
  return { handlers, shown, drawn };
}

/**
 * While the band runs, the count climbs with it, one day per piece of band,
 * so a tapped or clicked stay counts up just like a dragged one.
 */
function useCountUp(total: number, running: boolean): number {
  const [count, setCount] = useState(total);
  useEffect(() => {
    if (!running || total <= 1 || prefersReducedMotion()) { setCount(total); return; }
    const step = RANGE_GROW_MS / total;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const next = Math.min(total, Math.floor((now - start) / step) + 1);
      setCount(next);
      if (next < total) frame = requestAnimationFrame(tick);
    };
    setCount(1);
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [total, running]);
  return count;
}

/**
 * The line under the calendar: how many days the stay has, centred. It keeps
 * its height when empty, so the calendar never jumps.
 */
export function RangeCount({ from, to, growing = false }: { from?: string; to?: string; growing?: boolean }) {
  const total = from && to ? stayLength(from, to) : from ? 1 : 0;
  const counted = useCountUp(total, growing);
  const n = growing ? counted : total;
  return (
    <p aria-live="polite" className="mt-3 min-h-6 text-center text-ui text-muted">
      {n > 0 && (
        <>
          <span className="font-semibold tabular-nums text-ink">{n === 1 ? t("search.day", { count: n }) : t("search.days", { count: n })}</span>{t("search.selected")}
          {from && !to && t("search.pickDeparture")}
        </>
      )}
    </p>
  );
}

export type BandDay = {
  /** Arrival or departure: a filled circle. */
  edge: boolean;
  /** Departure that fills only when the band reaches it. */
  arriving: boolean;
  /** Style for the day's circle while the band runs. */
  edgeStyle?: CSSProperties;
};

/**
 * The band behind one day of the calendar, plus how its circle should look.
 * `col` is the weekday column (0 = Monday); the band rounds off at the ends of
 * each week row and at the first and last day of the month.
 */
export function bandFor({
  iso, from, to, col, firstOfMonth, lastOfMonth, growing,
}: {
  iso: string;
  from?: string;
  to?: string;
  col: number;
  firstOfMonth: boolean;
  lastOfMonth: boolean;
  growing: boolean;
}): { band: ReactElement | null; day: BandDay } {
  const isFrom = iso === from;
  const isTo = iso === to;
  const day: BandDay = { edge: isFrom || isTo, arriving: false };
  if (!from || !to || to === from || iso < from || iso > to) return { band: null, day };

  const n = stayLength(from, to);
  const k = stayLength(from, iso) - 1;
  const step = RANGE_GROW_MS / n;
  if (growing && isTo) {
    day.arriving = true;
    day.edgeStyle = { animationDelay: `${Math.round(k * step)}ms` };
  }

  const rowStart = col === 0 || firstOfMonth;
  const rowEnd = col === 6 || lastOfMonth;
  // An arrival at the end of a row, or a departure at its start, has no band
  // beside it in that row.
  if ((isFrom && rowEnd) || (isTo && rowStart)) return { band: null, day };

  const shape = isFrom
    ? "left-1/2 right-0"
    : isTo
      ? "left-0 right-1/2"
      : `${rowStart ? "left-1 rounded-l-full" : "left-0"} ${rowEnd ? "right-1 rounded-r-full" : "right-0"}`;
  const style = growing
    ? ({ "--swd-range-step": `${step.toFixed(1)}ms`, "--swd-range-k": k } as CSSProperties)
    : undefined;
  return {
    band: <span aria-hidden="true" className={`swd-range-band ${shape} ${growing ? "swd-range-grow" : ""}`} style={style} />,
    day,
  };
}
