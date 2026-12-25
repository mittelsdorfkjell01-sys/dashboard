/**
 * The bottom dock's morph (2026-12-25, user choice M1 "Aus der Pille"): on
 * Spots the island is the dark pill; on Wind/Wellen it lies on the crest of
 * the forecast strip, which rises out of the pill in one movement and turns
 * light on the way. Closing plays the same movement back: the strip shrinks
 * into the pill and the pill drops to the bottom, dark again.
 *
 * Layout and colours come from CSS (public-map.css, map-island.css); this
 * only plays the in-between: the island slides (FLIP), its registered colour
 * variables cross over mid-way, the strip is clipped from the pill's box to
 * its own. The leaving strip is the very node React just removed, put back
 * for the length of the movement as an inert copy.
 */

export const MORPH_MS = 560;
const MORPH_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
const SLIDE_MS = 380;
const SLIDE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** The island's colours (registered in map-island.css). */
const ISLAND_COLORS = ["--island-ground", "--island-fg", "--island-fg-soft", "--island-pill", "--island-pill-fg", "--island-sep"] as const;
/** Where in the movement the colours cross over (dark → light on opening). */
const COLOR_FROM = 0.37;
const COLOR_TO = 0.5;
/** The strip's figures come in once it nearly has its size, and leave first. */
const CONTENT_AT = 0.8;
/** The clip's room for the strip's shadow at full size. */
const SHADOW_ROOM = 24;

export type DockSnapshot = {
  docked: boolean;
  islandTop: number;
  bar: DOMRect;
  colors: string[];
  strip: HTMLElement | null;
  stripRect: DOMRect | null;
};

export function snapshotDock(dock: HTMLElement, docked: boolean): DockSnapshot | null {
  const island = dock.querySelector<HTMLElement>(".swd-island");
  const bar = island?.querySelector<HTMLElement>(".swd-island-bar");
  if (!island || !bar) return null;
  const style = getComputedStyle(island);
  const strip = dock.querySelector<HTMLElement>(".swd-pm-strip:not(.is-leaving)");
  return {
    docked,
    islandTop: island.getBoundingClientRect().top,
    bar: bar.getBoundingClientRect(),
    colors: ISLAND_COLORS.map((name) => style.getPropertyValue(name).trim()),
    strip,
    stripRect: strip?.getBoundingClientRect() ?? null,
  };
}

/** The clip that leaves only `inner` of an element whose box is `outer`. */
function insetOf(inner: DOMRect, outer: DOMRect, radius: number): string {
  const top = inner.top - outer.top;
  const right = outer.right - inner.right;
  const bottom = outer.bottom - inner.bottom;
  const left = inner.left - outer.left;
  return `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`;
}

function fullClip(element: HTMLElement): string {
  const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 14;
  return `inset(-${SHADOW_ROOM}px round ${radius + SHADOW_ROOM}px)`;
}

/** Opening crosses over at COLOR_FROM–COLOR_TO; closing, the mirror. */
function colorFrames(name: string, from: string, to: string, opening: boolean): Keyframe[] {
  const [a, b] = opening ? [COLOR_FROM, COLOR_TO] : [1 - COLOR_TO, 1 - COLOR_FROM];
  return [
    { [name]: from, offset: 0 },
    { [name]: from, offset: a },
    { [name]: to, offset: b },
    { [name]: to, offset: 1 },
  ];
}

/**
 * Plays the change from `before` to `now` and returns a cancel function
 * (removes a leaving copy). Without a mode change between Spots and the
 * weather the island only slides, as before.
 */
export function playDockMorph(dock: HTMLElement, before: DockSnapshot, now: DockSnapshot): () => void {
  const island = dock.querySelector<HTMLElement>(".swd-island");
  if (!island) return () => {};
  const dy = before.islandTop - now.islandTop;
  if (before.docked === now.docked) {
    if (Math.abs(dy) >= 1) island.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: SLIDE_MS, easing: SLIDE_EASE });
    return () => {};
  }

  const timing: KeyframeAnimationOptions = { duration: MORPH_MS, easing: MORPH_EASE };
  const animations: Animation[] = [];
  if (Math.abs(dy) >= 1) animations.push(island.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], timing));
  ISLAND_COLORS.forEach((name, i) => {
    const from = before.colors[i];
    const to = now.colors[i];
    if (from && to && from !== to) animations.push(island.animate(colorFrames(name, from, to, now.docked), { duration: MORPH_MS }));
  });
  const dark = before.docked ? now.colors[0] : before.colors[0];
  const radius = now.bar.height / 2;

  // Opening: the new strip grows out of the pill's old box.
  if (now.docked && now.strip && now.stripRect) {
    const strip = now.strip;
    strip.getAnimations().forEach((animation) => animation.cancel());
    const light = getComputedStyle(strip).backgroundColor;
    animations.push(strip.animate([{ clipPath: insetOf(before.bar, now.stripRect, before.bar.height / 2) }, { clipPath: fullClip(strip) }], timing));
    if (dark) animations.push(strip.animate(colorFrames("backgroundColor", dark, light, true), { duration: MORPH_MS }));
    for (const child of Array.from(strip.children)) {
      animations.push(child.animate([{ opacity: 0, offset: 0 }, { opacity: 0, offset: CONTENT_AT }, { opacity: 1, offset: 1 }], { duration: MORPH_MS }));
    }
    return () => animations.forEach((animation) => animation.cancel());
  }

  // Closing: the strip React just removed shrinks into the pill's new box.
  const ghost = before.strip;
  const rect = before.stripRect;
  if (!now.docked && ghost && rect && !ghost.isConnected) {
    const frame = dock.getBoundingClientRect();
    ghost.classList.add("is-leaving");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    Object.assign(ghost.style, {
      left: `${rect.left - frame.left}px`,
      top: `${rect.top - frame.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    dock.appendChild(ghost);
    const light = getComputedStyle(ghost).backgroundColor;
    const shrink = ghost.animate([{ clipPath: fullClip(ghost) }, { clipPath: insetOf(now.bar, rect, radius) }], { ...timing, fill: "forwards" });
    if (dark) ghost.animate(colorFrames("backgroundColor", light, dark, false), { duration: MORPH_MS, fill: "forwards" });
    // The copy has lost its scroll position: its figures stay hidden.
    for (const child of Array.from(ghost.children)) (child as HTMLElement).style.opacity = "0";
    const remove = () => ghost.remove();
    shrink.onfinish = remove;
    shrink.oncancel = remove;
    return () => { animations.forEach((animation) => animation.cancel()); shrink.cancel(); remove(); };
  }
  return () => animations.forEach((animation) => animation.cancel());
}
