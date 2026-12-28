/**
 * The back/close capsule's approach (2026-12-28, "Hohe Kapsel"): with a mouse,
 * the capsule behind every `.back-glyph` grows in as the pointer comes near.
 * One document-wide listener writes `--near` (0 at 72px from the control's
 * centre, 1 at 22px, i.e. on the target) on each control in reach; the CSS in
 * index.css turns it into the capsule's opacity and size. Touch input is left
 * alone: there the capsule always stands.
 *
 * While a button is held (dragging a map, selecting text) nothing is measured,
 * so a pan never pays for layout reads.
 */
export const NEAR_FAR_PX = 72;
export const NEAR_FULL_PX = 22;

/** 0 beyond `NEAR_FAR_PX`, 1 within `NEAR_FULL_PX`, linear between. */
export function nearness(distance: number): number {
  if (distance >= NEAR_FAR_PX) return 0;
  if (distance <= NEAR_FULL_PX) return 1;
  return (NEAR_FAR_PX - distance) / (NEAR_FAR_PX - NEAR_FULL_PX);
}

let installed = false;

export function installBackGlyphNear(): void {
  if (installed || typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  installed = true;

  let frame = 0;
  let x = 0;
  let y = 0;
  let lit = new Set<HTMLElement>();

  const clear = () => {
    lit.forEach((element) => element.style.removeProperty("--near"));
    lit = new Set();
  };
  const update = () => {
    frame = 0;
    const next = new Set<HTMLElement>();
    document.querySelectorAll<HTMLElement>(".back-glyph").forEach((element) => {
      const box = element.getBoundingClientRect();
      if (!box.width) return;
      const near = nearness(Math.hypot(x - (box.left + box.width / 2), y - (box.top + box.height / 2)));
      if (near <= 0) return;
      element.style.setProperty("--near", near.toFixed(3));
      next.add(element);
    });
    lit.forEach((element) => {
      if (!next.has(element)) element.style.removeProperty("--near");
    });
    lit = next;
  };

  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType !== "mouse" || event.buttons) return;
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = window.requestAnimationFrame(update);
    },
    { passive: true },
  );
  document.documentElement.addEventListener("pointerleave", clear);
  window.addEventListener("blur", clear);
}
