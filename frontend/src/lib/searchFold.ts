/**
 * "Zur Lupe falten": the landing hero search folds into its docked header
 * control. When the header docks, a short-lived, inert copy of the hero trigger
 * takes the trigger's place and plays a staggered fold onto the header target:
 *
 *   1. the label fades out,
 *   2. the bar narrows/shortens to the target's size,
 *   3. it rises into the header slot,
 *   4. its chrome settles into the target's (bare glyph on mobile, the compact
 *      pill's card shadow on desktop).
 *
 * The real header control shows at once and the copy folds in underneath it,
 * so the bar reads as sliding into the control that is already there; the
 * control's own label (desktop pill) only appears once the fold has landed. Like the rest of
 * the header hardening it is *triggered and time-based*, never scroll-linked:
 * it looks the same whether the page is scrolled slowly or flicked.
 */

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Stagger in ms. */
export const FOLD_TIMING = {
  label: 80,
  shrinkDelay: 40,
  shrink: 200,
  riseDelay: 100,
  rise: 260,
  chromeDelay: 180,
  chrome: 140,
  handOff: 100,
} as const;

/** Mobile lands on the bare header lupe; desktop on the compact pill. */
export type FoldEnd = "glyph" | "pill";

export interface SearchFold {
  /** Resolves once the fold has landed on the target (not on cancel). */
  finished: Promise<void>;
  /** Fade the copy out over the hand-off and remove it. */
  handOff: () => void;
  /** Stop immediately and remove the copy (un-docking, unmount). */
  cancel: () => void;
}

const timing = (duration: number, delay = 0): KeyframeAnimationOptions => ({
  duration,
  delay,
  easing: EASE,
  fill: "both",
});

/**
 * Plays the fold inside `layer` (a non-transformed child of the fixed header,
 * so `position: fixed` coordinates are viewport coordinates). Returns null when
 * there is nothing sensible to animate: the caller then shows the target
 * straight away.
 */
export function playSearchFold(
  layer: HTMLElement,
  source: HTMLElement,
  target: HTMLElement,
  end: FoldEnd,
): SearchFold | null {
  if (typeof source.animate !== "function") return null;
  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  // Nothing to fold from (already scrolled far past — a reload mid-page or a
  // hard flick) or nothing to land on (target not laid out yet).
  if (from.width === 0 || from.bottom <= 0 || to.width === 0) return null;

  const ghost = document.createElement("div");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("data-landing-search-fold-ghost", "");
  ghost.inert = true;
  ghost.style.cssText = `position:fixed;margin:0;pointer-events:none;left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px;`;

  const clone = source.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  clone.tabIndex = -1;
  Object.assign(clone.style, {
    width: "100%",
    height: "100%",
    minHeight: "0",
    boxSizing: "border-box",
    overflow: "hidden",
    transform: "none",
  });
  ghost.appendChild(clone);
  layer.appendChild(ghost);

  const animations: Animation[] = [];
  const label = clone.querySelector<HTMLElement>("[data-fold-label]");
  if (label) {
    label.style.overflow = "hidden";
    label.style.whiteSpace = "nowrap";
    animations.push(label.animate([{ opacity: 1 }, { opacity: 0 }], timing(FOLD_TIMING.label)));
    if (end === "glyph") {
      // Collapse the label's width and the flex gap, so the glyph ends exactly
      // centred in the square, where the header lupe sits.
      const gap = parseFloat(getComputedStyle(clone).columnGap) || 0;
      const width = label.getBoundingClientRect().width;
      animations.push(
        label.animate(
          [
            { maxWidth: `${width}px`, marginInlineStart: "0px" },
            { maxWidth: "0px", marginInlineStart: `${-gap}px` },
          ],
          timing(FOLD_TIMING.shrink, FOLD_TIMING.shrinkDelay),
        ),
      );
    }
  }

  animations.push(
    ghost.animate(
      [
        { left: `${from.left}px`, width: `${from.width}px`, height: `${from.height}px` },
        { left: `${to.left}px`, width: `${to.width}px`, height: `${to.height}px` },
      ],
      timing(FOLD_TIMING.shrink, FOLD_TIMING.shrinkDelay),
    ),
    ghost.animate(
      [{ top: `${from.top}px` }, { top: `${to.top}px` }],
      timing(FOLD_TIMING.rise, FOLD_TIMING.riseDelay),
    ),
  );

  const startChrome = getComputedStyle(clone);
  const cardShadow = getComputedStyle(document.documentElement).getPropertyValue("--sw-shadow-card").trim();
  animations.push(
    clone.animate(
      [
        {
          backgroundColor: startChrome.backgroundColor,
          borderColor: startChrome.borderTopColor,
          boxShadow: startChrome.boxShadow,
        },
        end === "glyph"
          ? { backgroundColor: "transparent", borderColor: "transparent", boxShadow: "none" }
          : {
              backgroundColor: startChrome.backgroundColor,
              borderColor: startChrome.borderTopColor,
              boxShadow: cardShadow || "none",
            },
      ],
      timing(FOLD_TIMING.chrome, FOLD_TIMING.chromeDelay),
    ),
  );

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    animations.forEach((animation) => animation.cancel());
    ghost.remove();
  };

  return {
    finished: Promise.all(animations.map((animation) => animation.finished)).then(() => undefined),
    handOff: () => {
      if (removed) return;
      const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], timing(FOLD_TIMING.handOff));
      fade.finished.then(remove, remove);
    },
    cancel: remove,
  };
}
