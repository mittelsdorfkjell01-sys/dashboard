import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, type LinkProps } from "react-router-dom";
import { t } from "i18next";
import { MapIcon } from "../lib/icons";
import { useFooterLift } from "../lib/useFooterLift";

/** Scroll distance after which the pill drops to the bottom edge. */
export const MAP_PILL_DROP_Y = 24;
/** ...and back above this one it returns to the row. */
const MAP_PILL_LIFT_Y = 8;

const IO = "cubic-bezier(0.65, 0, 0.35, 1)";
const EO = "cubic-bezier(0.22, 1, 0.36, 1)";
const DISC = 44;

/**
 * The landing's "Karte" pill ("Tropfen", chosen 2026-12-25). When the page
 * opens it sits in the heading row of the first spot row: centred on desktop,
 * as a round map disc right of the filter on phones (the row has no room for
 * the full pill there). From the first few px of scroll it drops to its
 * floating place, bottom-centre: it draws itself in to the round disc, falls,
 * and rolls out to the pill again; scrolling back to the top plays it in
 * reverse. No shadow, in either place (2026-12-25).
 *
 * One link throughout: an invisible spacer keeps its place in the row, the
 * link sits over it at rest and is `fixed` once dropped. The drop itself is a
 * FLIP animation on that link (transform and width), not a second element.
 * Like MapPill it rides above the footer once that scrolls into view.
 */
export default function LandingMapPill({
  to,
  state,
  onIntent,
  discAtRest = false,
}: {
  to: LinkProps["to"];
  state?: LinkProps["state"];
  onIntent?: () => void;
  /** Phones: the round icon-only disc while it sits in the heading row. */
  discAtRest?: boolean;
}) {
  const [dropped, setDropped] = useState(
    () => typeof window !== "undefined" && window.scrollY >= MAP_PILL_DROP_Y,
  );
  const lift = useFooterLift();
  const spacerRef = useRef<HTMLSpanElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const shown = useRef<boolean | null>(null);
  const lastDrop = useRef<DOMRect | null>(null);
  const running = useRef<Animation[]>([]);

  useEffect(() => {
    let frame = 0;
    // A little hysteresis: a jiggle around the drop point must not bounce it.
    const next = (was: boolean) => (was ? window.scrollY >= MAP_PILL_LIFT_Y : window.scrollY >= MAP_PILL_DROP_Y);
    const update = () => {
      frame = 0;
      setDropped(next);
      if (shown.current && linkRef.current) lastDrop.current = linkRef.current.getBoundingClientRect();
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(() => {
        frame = 0;
        setDropped(next);
      });
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", update);
    };
  }, []);

  const discNow = !dropped && discAtRest;

  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = dropped;
    const link = linkRef.current;
    const label = labelRef.current;
    const spacer = spacerRef.current;
    if (!link || !label || !spacer) return;
    if (before === null || before === dropped) {
      if (dropped) lastDrop.current = link.getBoundingClientRect();
      return;
    }
    running.current.forEach((animation) => animation.cancel());
    running.current = [];
    const now = link.getBoundingClientRect();
    const restBox = spacer.getBoundingClientRect();
    const dropBox = dropped ? now : lastDrop.current;
    if (dropped) lastDrop.current = now;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !dropBox || typeof link.animate !== "function") return;

    const from = dropped ? restBox : dropBox;
    const end = dropped ? dropBox : restBox;
    const labelWidth = label.scrollWidth;
    const isDisc = (box: DOMRect) => Math.abs(box.width - DISC) < 1;
    // Where the element's centre sits for a given width: the dropped link is
    // centred by margin, the resting one is pinned left over its spacer.
    const centreFor = (width: number) => (dropped ? now.left + now.width / 2 : now.left + width / 2);
    type Step = { cx: number; top: number; width: number; pill: boolean; dur: number; ease: string };
    const steps: Step[] = [{ cx: from.left + from.width / 2, top: from.top, width: from.width, pill: !isDisc(from), dur: 0, ease: IO }];
    if (!isDisc(from)) steps.push({ ...steps[0], width: DISC, pill: false, dur: dropped ? 180 : 160, ease: IO });
    steps.push({ cx: end.left + end.width / 2, top: end.top, width: DISC, pill: false, dur: dropped ? 360 : 340, ease: IO });
    if (!isDisc(end)) steps.push({ cx: end.left + end.width / 2, top: end.top, width: end.width, pill: true, dur: dropped ? 240 : 220, ease: EO });
    const total = steps.reduce((sum, step) => sum + step.dur, 0);
    let at = 0;
    const offsets = steps.map((step) => (at += step.dur) / total);
    // Each keyframe's easing runs into the next one: the next step's curve.
    const easing = (i: number) => steps[Math.min(i + 1, steps.length - 1)].ease;

    running.current = [
      link.animate(
        steps.map((step, i) => ({
          offset: offsets[i],
          easing: easing(i),
          transform: `translate(${step.cx - centreFor(step.width)}px, ${step.top - now.top}px)`,
          width: `${step.width}px`,
          paddingLeft: step.pill ? "1rem" : "0px",
          paddingRight: step.pill ? "1rem" : "0px",
          columnGap: step.pill ? "0.375rem" : "0px",
          borderRadius: step.pill ? "14px" : `${DISC / 2}px`,
        })),
        { duration: total },
      ),
      label.animate(
        steps.map((step, i) => ({
          offset: offsets[i],
          easing: easing(i),
          maxWidth: step.pill ? `${labelWidth}px` : "0px",
          opacity: step.pill ? 1 : 0,
        })),
        { duration: total },
      ),
    ];
  }, [dropped]);

  useLayoutEffect(() => () => running.current.forEach((animation) => animation.cancel()), []);

  const shape = (disc: boolean) =>
    disc ? "h-11 w-11 gap-0 rounded-full px-0" : "min-h-11 w-max gap-1.5 rounded-card px-4 py-2";

  return (
    <span className="relative inline-flex shrink-0">
      {/* Holds the pill's place in the row, also while it floats below. */}
      <span
        ref={spacerRef}
        aria-hidden
        className={`invisible flex items-center text-ui ${shape(discAtRest)}`}
      >
        {!discAtRest && <span>{t("map.pill")}</span>}
        <MapIcon className="text-body" />
      </span>
      <Link
        ref={linkRef}
        to={to}
        state={state}
        aria-label={t("map.openMap")}
        data-landing-map-pill={dropped ? "dropped" : "rest"}
        onPointerEnter={onIntent}
        onFocus={onIntent}
        onTouchStart={onIntent}
        // Dropped: clear of the iPhone home indicator, riding above the
        // footer by `translate` (the drop animates `transform`, so the two
        // never fight). Centred by margin, not translate(-50%).
        style={dropped ? { bottom: "calc(1.5rem + env(safe-area-inset-bottom, 0px))", translate: lift ? `0 -${lift}px` : undefined } : undefined}
        className={`flex items-center justify-center overflow-hidden bg-page text-ui font-normal text-ink ${
          dropped ? "fixed inset-x-0 z-sticky mx-auto" : "absolute inset-0"
        } ${shape(discNow)}`}
      >
        <span
          ref={labelRef}
          className={`overflow-hidden whitespace-nowrap ${discNow ? "max-w-0 opacity-0" : ""}`}
        >
          {t("map.pill")}
        </span>
        <MapIcon className="shrink-0 text-body" />
      </Link>
    </span>
  );
}
