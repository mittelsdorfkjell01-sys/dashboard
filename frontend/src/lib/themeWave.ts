import { applyTheme, type Theme } from "./theme";

/** One switch of the theme, long enough to read as a wave and no longer. */
const WAVE_MS = 450;
const WAVE_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
const WAVE_LENGTH = 195;
const WAVE_HEIGHT = 14;
const POINT_STEP = 10;

/** The wave on screen, if any. */
let current: ViewTransition | null = null;

/**
 * The dark page's outline with a wavy top edge at `edgeY`. Both keyframes have
 * the same number of points, so the browser can move one into the other;
 * shifting `offsetX` by a wavelength makes the wave travel sideways as it rises.
 */
export function wavePolygon(width: number, height: number, edgeY: number, offsetX: number): string {
  const count = Math.ceil((width + WAVE_LENGTH) / POINT_STEP) + 1;
  const points: string[] = [];
  for (let i = 0; i <= count; i += 1) {
    const x = i * POINT_STEP;
    const y = edgeY + WAVE_HEIGHT * Math.sin((2 * Math.PI * x) / WAVE_LENGTH);
    points.push(`${x + offsetX}px ${y.toFixed(1)}px`);
  }
  const right = width + 2 * WAVE_LENGTH;
  const bottom = height + 4 * WAVE_HEIGHT;
  points.push(`${right}px ${bottom}px`, `${-WAVE_LENGTH - POINT_STEP}px ${bottom}px`);
  return `polygon(${points.join(",")})`;
}

/**
 * Switches the theme like a tide (2026-12-22): dark rises from the bottom edge
 * with a wave as its rim, and going light it runs back down the same way.
 *
 * The browser's view transition holds a picture of the page before and after;
 * the dark one always lies on top and only its outline moves. `update` runs
 * together with the switch, so React state can change in the same step (wrap
 * it in `flushSync`). Without view transitions, or with reduced motion, the
 * theme simply changes.
 */
export function switchThemeWithWave(next: Theme, update: () => void): void {
  const root = document.documentElement;
  const change = () => {
    applyTheme(next);
    update();
  };
  if (
    typeof document.startViewTransition !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    change();
    return;
  }

  const rising = next === "dark";
  root.dataset.themeWave = rising ? "rise" : "fall";
  const transition = document.startViewTransition(change);
  let wave: Animation | null = null;
  transition.ready
    .then(() => {
      const width = window.innerWidth;
      // The picture can be taller than the window (a phone's address bar).
      const height = Math.max(window.innerHeight, window.screen.height);
      const below = wavePolygon(width, height, height + WAVE_HEIGHT + 2, -WAVE_LENGTH);
      const above = wavePolygon(width, height, -WAVE_HEIGHT - 2, 0);
      wave = root.animate(
        { clipPath: rising ? [below, above] : [above, below] },
        {
          duration: WAVE_MS,
          easing: WAVE_EASE,
          fill: "both",
          pseudoElement: rising ? "::view-transition-new(root)" : "::view-transition-old(root)",
        },
      );
    })
    // Skipped (a second tap, a hidden tab): the theme has changed regardless.
    .catch(() => {});
  const done = () => {
    // Its held end state would otherwise clip the next wave's pictures.
    wave?.cancel();
    // A second tap may already have started the next wave.
    if (current === transition) delete root.dataset.themeWave;
  };
  current = transition;
  transition.finished.then(done, done);
}
