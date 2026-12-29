import { TUNING } from "./mapTuning";
/**
 * Frame pacing for the wind streaks (2026-12-28, "smoother, as if it had
 * more fps"). An even rhythm reads smoother than a fast but uneven one, so
 * the streaks run at a steady divisor of the display's refresh rate and never
 * jump between rates frame by frame:
 *
 * - 60 Hz screen: every frame (60 fps); if frames keep coming late, every
 *   second one (steady 30 fps), and as a last resort every fourth (15 fps).
 * - 90/120 Hz screens: every second frame, so ~60 fps (the animation gains
 *   little from more, the battery a lot).
 *
 * It steps down (slower) when a quarter of the last second's frames were
 * late, and back up after a quiet spell; a step up that fails waits twice as
 * long before the next try. Before 2026-12-28 a slow frame made the next one
 * wait twice its cost, which made the rhythm itself uneven.
 */
export const MAX_DIVISOR = TUNING.maxFrameDivisor.value;
const WINDOW_MS = 1000;
const LATE_FACTOR = 1.5;
const LATE_SHARE = 0.25;
const MIN_FRAMES = 8;
const FIRST_RETRY_MS = 3000;
const MAX_RETRY_MS = 60_000;
/** A frame whose main-thread part stays under this share of the faster rate's budget may try it. */
const COST_SHARE = 0.4;

export class FramePacer {
  /** Display refresh interval (ms), estimated from animation-frame gaps. */
  vsync = 1000 / 60;
  divisor = 1;
  private frames: { at: number; late: boolean }[] = [];
  private lastDrawn = 0;
  private changedAt = 0;
  private retryMs = FIRST_RETRY_MS;
  private steppedUpAt = -1;
  private cost = 0;

  /** No input for a while (option 11): half the rate, ~30 fps. */
  private idle = false;

  /** The lowest divisor this screen gets: ~60 fps at most, ~30 when idle. */
  get base(): number { return (this.vsync < 11 ? 2 : 1) * (this.idle ? 2 : 1); }

  /** Idle after a minute without input (option 11); input brings the full rate back at once. */
  setIdle(idle: boolean) {
    if (idle === this.idle) return;
    this.idle = idle;
    this.divisor = Math.max(this.base, idle ? this.divisor : this.divisor / 2);
    this.frames = [];
  }

  /** Gap between two animation frames (ms): keeps the refresh estimate. */
  noteFrameGap(gap: number) {
    if (!(gap > 4) || gap > 50) return;
    // Snaps down to the shortest gap seen, drifts up slowly (a screen can change rate).
    this.vsync = gap < this.vsync ? (this.vsync + gap) / 2 : this.vsync + (gap - this.vsync) * 0.002;
    if (this.divisor < this.base) this.divisor = this.base;
  }

  /** Animation frames to let pass before the next streak frame. */
  get wait(): number { return Math.max(this.divisor, this.base) - 1; }

  /** A streak frame is on screen: `cost` is its main-thread part (ms). */
  drawn(now: number, cost: number) {
    const interval = this.lastDrawn ? now - this.lastDrawn : 0;
    this.lastDrawn = now;
    this.cost += (cost - this.cost) * 0.1;
    const divisor = Math.max(this.divisor, this.base);
    const late = interval > LATE_FACTOR * divisor * this.vsync;
    this.frames.push({ at: now, late });
    while (this.frames.length && this.frames[0].at < now - WINDOW_MS) this.frames.shift();
    if (now - this.changedAt < WINDOW_MS) return;
    const lateShare = this.frames.filter((frame) => frame.late).length / this.frames.length;
    if (this.frames.length >= MIN_FRAMES && lateShare >= LATE_SHARE && divisor < MAX_DIVISOR) {
      // A step up that did not hold: wait longer before trying again.
      if (this.steppedUpAt >= 0 && now - this.steppedUpAt < this.retryMs + WINDOW_MS) this.retryMs = Math.min(MAX_RETRY_MS, this.retryMs * 2);
      this.set(divisor * 2, now);
      this.steppedUpAt = -1;
      return;
    }
    const fasterBudget = (divisor / 2) * this.vsync;
    if (divisor > this.base && lateShare === 0 && now - this.changedAt >= this.retryMs && this.cost < COST_SHARE * fasterBudget) {
      this.set(divisor / 2, now);
      this.steppedUpAt = now;
    }
  }

  /** Forget the rhythm (the animation paused). */
  reset() { this.lastDrawn = 0; this.frames = []; }

  private set(divisor: number, now: number) {
    this.divisor = Math.max(this.base, Math.min(MAX_DIVISOR, divisor));
    this.changedAt = now;
    this.frames = [];
  }
}

/** Streak density per load level (option 10): full, three quarters, half. */
export const DENSITY_AT_LEVEL = [1, 0.75, 0.5, 0.5] as const;
/** From this level on the colour field's sheltered tiles are built coarser. */
export const COARSE_FIELD_LEVEL = 3;
const STRAIN_MS = 2000;
const EASE_MS = 10_000;

/**
 * The load governor (option 10, 2026-12-29). When the frame pacer has had to
 * slow the streaks down (its divisor above the screen's base) for two seconds,
 * the map does less per frame instead: first fewer streaks (level 1, 2), then
 * coarser sheltered field tiles (level 3). Never fewer data: every hour,
 * every tile and every value stays. Ten quiet seconds step back one level.
 */
export class LoadGovernor {
  level = 0;
  private strainedSince = -1;
  private easySince = -1;

  /** Called once per streak frame; true when the level changed. */
  update(now: number, strained: boolean): boolean {
    if (strained) {
      this.easySince = -1;
      if (this.strainedSince < 0) this.strainedSince = now;
      if (now - this.strainedSince >= STRAIN_MS && this.level < DENSITY_AT_LEVEL.length - 1) {
        this.level += 1;
        this.strainedSince = now;
        return true;
      }
      return false;
    }
    this.strainedSince = -1;
    if (this.easySince < 0) this.easySince = now;
    if (now - this.easySince >= EASE_MS && this.level > 0) {
      this.level -= 1;
      this.easySince = now;
      return true;
    }
    return false;
  }
}
