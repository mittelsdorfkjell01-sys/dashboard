import { useLayoutEffect, useRef } from "react";

type WordmarkSize = "sm" | "md" | "lg" | "xl" | "dock";

/**
 * Atom: the "surfwind data" wordmark — the single brand lockup used everywhere
 * (landing hero, shared header, admin). Replaces the old inconsistent mix of
 * this two-tone display wordmark and the plain "SpotInfo" text.
 *
 * Orange "surfwind" + neutral "data" in the MADE Mountain display face (see the
 * `.wordmark` base class). `tag` renders a small suffix pill, e.g. "Admin".
 */
const SIZE: Record<WordmarkSize, { brand: string; data: string }> = {
  sm: { brand: "text-lead", data: "text-micro" },
  md: { brand: "text-heading sm:text-heading", data: "text-ui sm:text-body" },
  lg: { brand: "text-heading-lg", data: "text-body" },
  xl: { brand: "text-heading-lg sm:text-display-lg", data: "text-body sm:text-heading" },
  // Landing header target size. It matches the former visual scale without
  // keeping the text permanently transformed after the glide completes.
  dock: { brand: "text-lead sm:text-heading", data: "text-micro sm:text-body" },
};

// Same length and house curve as the header's sideways glide.
const RESIZE_MS = 820;
const RESIZE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

type Box = { left: number; top: number; width: number };
const boxOf = (el: HTMLElement): Box => ({ left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth });

/**
 * Size change as a glide (`animateSize`, the landing dock). The words take
 * their new font size at once, then each starts drawn where and as large as
 * it just was and slides/scales into place with a transform ("FLIP"). Until
 * 2026-12-22 the font size itself was transitioned: a layout and a re-shaped,
 * re-painted line of text on every frame for 820 ms, with glyphs stepping
 * from pixel to pixel. A transform runs on the compositor; at rest the words
 * carry no transform and real font sizes, so the text stays sharp.
 * "surfwind" and "data" shrink by different ratios, so each word gets its own.
 * An interrupted glide starts from wherever the words are drawn right then.
 */
function useResizeGlide(
  words: React.RefObject<HTMLSpanElement | null>[],
  classes: string[],
  enabled: boolean,
) {
  const shown = useRef<string[] | null>(null);
  const running = useRef<(Animation | null)[]>([]);
  const key = classes.join("|");
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = classes;
    const els = words.map((ref) => ref.current);
    if (!before || before.join("|") === key || els.some((el) => !el)) return;
    const nodes = els as HTMLSpanElement[];
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!enabled || reduce || typeof nodes[0].animate !== "function") {
      running.current.forEach((animation) => animation?.cancel());
      return;
    }
    // Where each word is drawn now: its layout box at the old size, moved by
    // whatever glide is still under way.
    // (Origin is 0 0 while a glide runs, so e/f are the offset of the corner.)
    const drawn = nodes.map((el) => {
      const transform = getComputedStyle(el).transform;
      return new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
    });
    running.current.forEach((animation) => animation?.cancel());
    nodes.forEach((el, i) => { el.className = el.className.replace(classes[i], before[i]); });
    const from = nodes.map(boxOf);
    nodes.forEach((el, i) => { el.className = el.className.replace(before[i], classes[i]); });
    const to = nodes.map(boxOf);
    running.current = nodes.map((el, i) => {
      const m = drawn[i];
      const scale = (from[i].width * m.a) / (to[i].width || 1);
      const dx = from[i].left + m.e - to[i].left;
      const dy = from[i].top + m.f - to[i].top;
      if (Math.abs(scale - 1) < 0.001 && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return null;
      el.style.transformOrigin = "0 0";
      const animation = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: "none" }],
        { duration: RESIZE_MS, easing: RESIZE_EASE },
      );
      animation.onfinish = () => { if (running.current[i] === animation) el.style.transformOrigin = ""; };
      return animation;
    });
    // `classes` is captured through `key`, its joined form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  useLayoutEffect(() => () => running.current.forEach((animation) => animation?.cancel()), []);
}

export default function Wordmark({
  size = "md",
  tag,
  className = "",
  animateSize = false,
}: {
  size?: WordmarkSize;
  tag?: string;
  className?: string;
  animateSize?: boolean;
}) {
  const s = SIZE[size];
  const brandRef = useRef<HTMLSpanElement>(null);
  const dataRef = useRef<HTMLSpanElement>(null);
  useResizeGlide([brandRef, dataRef], [s.brand, s.data], animateSize);
  return (
    <span className={`inline-flex items-baseline leading-none ${className}`}>
      <span ref={brandRef} className={`wordmark ${s.brand} text-orange`}>{"surfwind"}</span>
      {/* A real space (collapsed by the flex row, the margin draws the gap):
          the visible text reads "surfwind data", matching the links'
          accessible names (axe 4.14 label-content-name-mismatch). */}
      {" "}
      <span ref={dataRef} className={`wordmark ml-1.5 align-baseline ${s.data} text-ink`}>
        {"data"}
      </span>
      {tag && (
        <span className="ml-2 self-center rounded-2xl bg-ink/5 px-2 py-0.5 text-caption font-medium text-muted">
          {tag}
        </span>
      )}
    </span>
  );
}
