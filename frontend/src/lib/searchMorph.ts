/**
 * "Scroll-Morph" (chosen 2026-12-25): the landing hero search turns into its
 * header control *with the finger*. Over the last `MORPH_RANGE` px before the
 * header line, the real hero button is lifted out of the flow (position:
 * fixed, its slot keeps its height) and drawn between its resting box and the
 * header target's box: narrower, flatter, rising. At the header line the
 * header control takes over; scrolling back plays it in reverse.
 *
 *  - desktop lands on the compact "Suchen" pill: the hero label fades out, the
 *    pill's own word fades in at the same spot;
 *  - phones land on the bare header lupe: the label fades out and the glass
 *    under the lupe fades away over the last stretch.
 *
 * Replaces the triggered, time-based fold (lib/searchFold, 2026-12-06). It is
 * the real button that moves, not a copy, so it stays clickable throughout.
 * Everything is written straight to the DOM from the header's scroll frame;
 * React does not render per frame for it.
 *
 * Smoothness (2026-12-27, "ruckelt manchmal"): the lifted button stays in its
 * slot (absolute, not fixed) and is moved by `transform`, so the page's own
 * scroll carries it on the compositor and the script only adds the part of
 * the way that the morph has already eased in. A fixed button had to be
 * re-placed by the script on every frame and lagged a frame behind the
 * scrolling photo. Its CSS transition and its backdrop blur are switched off
 * while it moves (re-blurring a resizing glass every frame was the costliest
 * paint); at 94 % white the blur is not visible anyway.
 */

/** Scroll distance of the morph, ending exactly at the header line. 240
 *  since 2026-12-26 (was 140, "zu schnell"). */
export const MORPH_RANGE = 240;
/** The wordmark's own, longer way to the left (2026-12-26: "deutlich
 *  langsamer"), ending at the same line. */
export const WORDMARK_RANGE = 480;
/** How quickly the drawn morph catches up with the scroll (ms): a wheel
 *  notch jumps the page, the morph glides after it. The page leaves only
 *  126–289 px between the bar and the header line (measured 2026-12-26 at
 *  1280×720 … 1920×1080), so the ranges above alone barely slow it down. */
export const MORPH_SMOOTH_MS = 170;
/** The wordmark trails much longer, so it drifts left clearly slower. */
export const WORDMARK_SMOOTH_MS = 420;

/** One smoothing step from `shown` towards `target` after `dt` ms; lands
 *  exactly on the target once within a hair of it. */
export function followProgress(shown: number, target: number, dt: number, smoothMs = MORPH_SMOOTH_MS): number {
  const next = shown + (target - shown) * (1 - Math.exp(-Math.max(0, dt) / smoothMs));
  return Math.abs(target - next) < 0.002 ? target : next;
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

type Box = { left: number; width: number; height: number; radius: number; padL: number; padR: number; gap: number };

export interface SearchMorph {
  /** Draw the morph at `progress` (0 = at rest in the hero, 1 = in the
   *  header). `top` is the hero slot's current top edge in viewport px.
   *  False while there is no header target to land on yet (it is lazy). */
  apply: (progress: number, top: number) => boolean;
  /** Back to the plain in-flow button (rest, docked, unmount). */
  reset: () => void;
}

/** The visible hero trigger: one of the two fold slots is display:none. */
function visibleSource(): HTMLButtonElement | null {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-landing-search-fold] button");
  for (const button of buttons) {
    if (button.getBoundingClientRect().width > 0) return button;
  }
  return null;
}

export function createSearchMorph(getTarget: () => HTMLElement | null, end: "glyph" | "pill"): SearchMorph {
  let source: HTMLButtonElement | null = null;
  let slot: HTMLElement | null = null;
  let rest: Box | null = null;
  /** Where the lifted button's origin (its offset parent) sits relative to
   *  the slot, read once with `rest`: left in the viewport (it never scrolls
   *  sideways) and its top below the slot's top edge. */
  let originLeft = 0;
  let originTop = 0;
  let active = false;

  const parts = (button: HTMLButtonElement) => ({
    label: button.querySelector<HTMLElement>("[data-fold-label]"),
    endLabel: button.querySelector<HTMLElement>("[data-morph-end-label]"),
    chrome: button.querySelector<HTMLElement>("[data-morph-chrome]"),
  });

  const reset = () => {
    if (!active || !source) {
      active = false;
      return;
    }
    const { label, endLabel, chrome } = parts(source);
    for (const prop of ["position", "left", "top", "width", "height", "margin", "transform", "transition", "willChange", "borderRadius", "paddingLeft", "paddingRight", "columnGap"] as const) {
      source.style[prop] = "";
    }
    delete source.dataset.morphing;
    if (label) label.style.opacity = "";
    if (endLabel) {
      endLabel.style.opacity = "";
      endLabel.style.left = "";
    }
    if (chrome) chrome.style.opacity = "";
    if (slot) {
      slot.style.height = "";
      slot.style.position = "";
    }
    active = false;
  };

  const apply = (progress: number, top: number) => {
    if (progress <= 0 || progress >= 1) {
      reset();
      return true;
    }
    const target = getTarget()?.getBoundingClientRect();
    if (!target || target.width === 0) {
      reset();
      return false;
    }
    if (!active) {
      source = visibleSource();
      slot = source?.closest<HTMLElement>("[data-landing-search-fold]") ?? null;
      if (!source || !slot) return false;
      // Measured in the flow, before the button is lifted out of it.
      const box = source.getBoundingClientRect();
      const style = getComputedStyle(source);
      rest = {
        left: box.left,
        width: box.width,
        height: box.height,
        radius: parseFloat(style.borderTopLeftRadius) || 0,
        padL: parseFloat(style.paddingLeft) || 0,
        padR: parseFloat(style.paddingRight) || 0,
        gap: parseFloat(style.columnGap) || 0,
      };
      // The slot keeps the button's height, so nothing around it moves (the
      // header reads its dock point from a sentinel in this slot).
      slot.style.height = `${box.height}px`;
      slot.style.position = "relative";
      const s = source.style;
      s.position = "absolute";
      s.left = "0px";
      s.top = "0px";
      s.margin = "0";
      s.transition = "none";
      s.willChange = "transform";
      source.dataset.morphing = "";
      const origin = ((source.offsetParent as HTMLElement | null) ?? slot).getBoundingClientRect();
      originLeft = origin.left;
      originTop = origin.top - top;
      active = true;
    }
    if (!source || !rest) return false;
    const e = ease(progress);
    const glyph = end === "glyph";
    // Phones end on a bare 44px lupe: the 36px lupe box needs 4px either side.
    const lupe = glyph ? (target.width - 36) / 2 : 0;
    const s = source.style;
    // `top` is where the slot is now; the page scroll moves the slot (and the
    // button with it) by itself, the transform only adds the eased way to
    // the header.
    const x = lerp(rest.left, target.left, e) - originLeft;
    const y = (target.top - top) * e - originTop;
    s.transform = `translate3d(${x}px, ${y}px, 0)`;
    s.width = `${lerp(rest.width, target.width, e)}px`;
    s.height = `${lerp(rest.height, target.height, e)}px`;
    s.borderRadius = `${lerp(rest.radius, glyph ? target.height / 2 : 14, e)}px`;
    const padL = lerp(rest.padL, glyph ? lupe : 16, e);
    s.paddingLeft = `${padL}px`;
    s.paddingRight = `${lerp(rest.padR, glyph ? lupe : 4, e)}px`;
    s.columnGap = `${lerp(rest.gap, 0, e)}px`;
    const { label, endLabel, chrome } = parts(source);
    if (label) label.style.opacity = String(1 - clamp01(progress * 2.5));
    if (endLabel) {
      endLabel.style.left = `${padL}px`;
      endLabel.style.opacity = String(clamp01(progress * 2 - 1));
    }
    if (chrome && glyph) chrome.style.opacity = String(1 - clamp01((progress - 0.75) / 0.25));
    return true;
  };

  return { apply, reset };
}

/**
 * The wordmark rides the same progress: from centred and large over the hero
 * to its docked place on the left, scaled to the docked size. At either end
 * it carries no scale, so its glyphs stay sharp at rest.
 */
export function wordmarkMorphTransform(progress: number, centerX: number, dockScale: number): string {
  if (progress >= 1) return "none";
  const e = ease(progress);
  const x = centerX * (1 - e);
  const scale = lerp(1, dockScale, e);
  return Math.abs(scale - 1) < 0.001 ? `translateX(${x}px)` : `translateX(${x}px) scale(${scale})`;
}
