import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Tilting and turning with the mouse (2026-12-28, tuned by the user in the
 * artifact "Kamera-Gefühl Meeresboden"; before: MapLibre's own right-drag at
 * a third of its speed). Right button or Ctrl + left button: up and down
 * tilts, sideways turns; the pressed wheel tilts only.
 *
 * - Sideways turns by the same amount per pixel wherever the pointer is.
 *   MapLibre turned around the map's centre off its middle band, so the
 *   further out the hand went, the less each pixel turned.
 * - The drag's recent direction decides what moves: within AXIS_LOCK_DEG of
 *   sideways only the turn, within it of up and down only the tilt, so a
 *   hand drifting while it pulls sideways keeps the view where it is.
 * - The map follows the hand smoothly (SMOOTH_MS), starts gently out of the
 *   flat view (START_DEG), slows down before the highest tilt (BRAKE_DEG,
 *   BRAKE_STRENGTH) and glides out briefly on release (GLIDE_MS).
 *
 * Done as a MapLibre handler: its frames come from the map's own render loop
 * and the map's events stay as they were (one movestart, pitch/rotate while
 * it moves, one moveend after the glide), so nothing listening to moveend
 * runs per frame.
 */
export const MOUSE_CAMERA = {
  turnDegPerPx: 0.3,
  tiltDegPerPx: 0.4,
  smoothMs: 120,
  startDeg: 6,
  brakeDeg: 20,
  brakeStrength: 0.5,
  glideMs: 60,
  axisLockDeg: 32,
} as const;

/** The minor axis moves in full from this many degrees past the lock. */
const AXIS_BLEND_DEG = 16;
/** The direction forgets the path behind it over about this many pixels. */
const MEMORY_PX = 24;
/** A press moves the camera only once the pointer has left this circle. */
const CLICK_TOLERANCE_PX = 2;
/** Velocity of the target over the last this many ms sets the glide. */
const GLIDE_WINDOW_MS = 80;
/** Close enough to land (degrees). */
const SETTLE_DEG = 0.05;
/** A frame counts as at most this long: real time on a slow device (2026-12-28:
 *  at 50 ms, a few frames a second stretched the follow many times over),
 *  but no leap after a hidden tab. */
const MAX_FRAME_MS = 250;
/** After release the camera lands within this long, however slow the frames. */
const SETTLE_DEADLINE_MS = 1200;

const RIGHT = 2;
const MIDDLE = 1;
const LEFT = 0;

interface Point2 { x: number; y: number }

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / Math.max(b - a, 1e-6)));
  return t * t * (3 - 2 * t);
};

/** How much of the minor axis moves, from the drag's direction: 0 within the lock of the major axis, 1 from AXIS_BLEND_DEG past it. */
export function axisShare(major: number, minor: number, lockDeg: number = MOUSE_CAMERA.axisLockDeg): number {
  if (lockDeg <= 0) return 1;
  const quiet = Math.tan((lockDeg * Math.PI) / 180);
  const full = Math.tan((Math.min(89, lockDeg + AXIS_BLEND_DEG) * Math.PI) / 180);
  const ratio = Math.abs(minor) / Math.max(Math.abs(major), 1e-6);
  return Math.min(1, Math.max(0, (ratio - quiet) / (full - quiet)));
}

/** Share of an upward tilt step at `pitch`: gentle out of the flat view, slower before `maxPitch`. */
export function tiltFactor(pitch: number, maxPitch: number, settings = MOUSE_CAMERA): number {
  let factor = 1;
  if (settings.startDeg > 0) factor *= 0.35 + 0.65 * smoothstep(0, settings.startDeg, pitch);
  if (settings.brakeDeg > 0) factor *= 1 - settings.brakeStrength * 0.92 * smoothstep(maxPitch - settings.brakeDeg, maxPitch, pitch);
  return factor;
}

const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;

type Result = { bearingDelta?: number; pitchDelta?: number; needsRenderFrame?: boolean; noInertia?: boolean };

class MouseCameraHandler {
  private enabled = true;
  /** Pressed button's job; null between drags. */
  private press: { turn: boolean; start: Point2; moving: boolean } | null = null;
  private last: Point2 | null = null;
  private dirX = 0;
  private dirY = 0;
  /** Where the camera is heading; it follows smoothly. */
  private pitch = 0;
  private bearing = 0;
  private velocity = { pitch: 0, bearing: 0 };
  private history: { t: number; pitch: number; bearing: number }[] = [];
  private animating = false;
  private frameAt = 0;
  private releasedAt = 0;

  constructor(private readonly map: MapLibreMap, private readonly canTurn: boolean) {}

  enable() { this.enabled = true; }
  disable() { this.enabled = false; this.reset(); }
  isEnabled() { return this.enabled; }
  isActive() { return Boolean(this.press?.moving) || this.animating; }

  reset() {
    this.press = null;
    this.last = null;
    this.animating = false;
    this.velocity = { pitch: 0, bearing: 0 };
    this.history = [];
  }

  private tilts() { return this.map.getMaxPitch() > 0; }

  mousedown(event: MouseEvent, point: Point2): Result | void {
    const turnTilt = (event.button === RIGHT && !event.ctrlKey) || (event.button === LEFT && event.ctrlKey);
    if (event.button === MIDDLE) event.preventDefault(); // no auto-scroll
    if (!this.tilts() || (!turnTilt && event.button !== MIDDLE)) return;
    if (this.press) return;
    this.press = { turn: turnTilt && this.canTurn, start: point, moving: false };
    this.last = point;
    this.dirX = this.dirY = 0;
    if (!this.animating) {
      this.pitch = this.map.getPitch();
      this.bearing = this.map.getBearing();
    }
    this.velocity = { pitch: 0, bearing: 0 };
    this.history = [];
  }

  mousemoveWindow(event: MouseEvent, point: Point2): Result | void {
    const press = this.press, last = this.last;
    if (!press || !last) return;
    if (!press.moving) {
      if (Math.hypot(point.x - press.start.x, point.y - press.start.y) < CLICK_TOLERANCE_PX) return;
      press.moving = true;
    }
    event.preventDefault();
    const dx = point.x - last.x, dy = point.y - last.y;
    this.last = point;
    const keep = Math.exp(-Math.hypot(dx, dy) / MEMORY_PX);
    this.dirX = this.dirX * keep + dx;
    this.dirY = this.dirY * keep + dy;
    const max = this.map.getMaxPitch();
    if (press.turn) this.bearing += dx * MOUSE_CAMERA.turnDegPerPx * axisShare(this.dirY, this.dirX);
    let tilt = -dy * MOUSE_CAMERA.tiltDegPerPx * (press.turn ? axisShare(this.dirX, this.dirY) : 1);
    if (tilt > 0) tilt *= tiltFactor(this.pitch, max);
    this.pitch = Math.min(max, Math.max(this.map.getMinPitch(), this.pitch + tilt));
    const now = performance.now();
    this.history.push({ t: now, pitch: this.pitch, bearing: this.bearing });
    while (this.history.length && now - this.history[0].t > GLIDE_WINDOW_MS) this.history.shift();
    if (!this.animating) { this.animating = true; this.frameAt = now; }
    return { needsRenderFrame: true };
  }

  mouseupWindow(event: MouseEvent): Result | void {
    const press = this.press;
    if (!press) return;
    if (event.button !== RIGHT && event.button !== MIDDLE && event.button !== LEFT) return;
    this.press = null;
    this.last = null;
    if (!press.moving) return;
    const now = performance.now();
    this.releasedAt = now;
    const recent = this.history.filter((entry) => now - entry.t < GLIDE_WINDOW_MS);
    if (MOUSE_CAMERA.glideMs > 0 && recent.length > 1 && !reducedMotion()) {
      const first = recent[0], end = recent[recent.length - 1];
      const dt = Math.max(16, end.t - first.t);
      this.velocity = { pitch: (end.pitch - first.pitch) / dt, bearing: (end.bearing - first.bearing) / dt };
      if (!this.animating) { this.animating = true; this.frameAt = now; }
    }
    this.history = [];
    return { needsRenderFrame: true };
  }

  /** A right-click on a map that tilts never opens the browser's menu. */
  contextmenu(event: MouseEvent): Result | void {
    if (this.tilts()) event.preventDefault();
  }

  renderFrame(): Result | void {
    if (!this.animating) return;
    const now = performance.now();
    const dt = Math.min(MAX_FRAME_MS, Math.max(0, now - this.frameAt));
    this.frameAt = now;
    const max = this.map.getMaxPitch(), min = this.map.getMinPitch();
    if (!this.press && (this.velocity.pitch || this.velocity.bearing)) {
      this.bearing += this.velocity.bearing * dt;
      const step = this.velocity.pitch * dt;
      this.pitch = Math.min(max, Math.max(min, this.pitch + (step > 0 ? step * tiltFactor(this.pitch, max) : step)));
      const decay = Math.exp(-dt / Math.max(1, MOUSE_CAMERA.glideMs / 3));
      this.velocity.pitch *= decay;
      this.velocity.bearing *= decay;
      if (Math.abs(this.velocity.pitch) < 1e-4 && Math.abs(this.velocity.bearing) < 1e-4) this.velocity = { pitch: 0, bearing: 0 };
    }
    const smooth = reducedMotion() ? 0 : MOUSE_CAMERA.smoothMs;
    const follow = smooth > 0 ? 1 - Math.exp(-dt / (smooth / 2.2)) : 1;
    const pitchGap = Math.min(max, Math.max(min, this.pitch)) - this.map.getPitch();
    const bearingGap = wrap(this.bearing - this.map.getBearing());
    if (this.press?.moving && Math.abs(pitchGap) < SETTLE_DEG && Math.abs(bearingGap) < SETTLE_DEG) {
      // A hand held still: no frames until it moves again (still active).
      this.animating = false;
      return;
    }
    const settled = !this.press?.moving && !this.velocity.pitch && !this.velocity.bearing
      && Math.abs(pitchGap) < SETTLE_DEG && Math.abs(bearingGap) < SETTLE_DEG;
    const late = !this.press && now - this.releasedAt > SETTLE_DEADLINE_MS;
    if (settled || late || (!this.press && follow >= 1 && !this.velocity.pitch && !this.velocity.bearing)) {
      this.velocity = { pitch: 0, bearing: 0 };
      // The last step lands exactly; the handler goes quiet in the same
      // frame, so the map fires its one moveend now.
      this.animating = false;
      return pitchGap || bearingGap ? { pitchDelta: pitchGap, bearingDelta: bearingGap, noInertia: true } : undefined;
    }
    return { pitchDelta: pitchGap * follow, bearingDelta: bearingGap * follow, noInertia: true, needsRenderFrame: true };
  }
}

function reducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

interface HandlerManagerLike { _add(name: string, handler: unknown, allowed?: string[]): void }

/**
 * Puts this mouse camera on `map` in place of MapLibre's right-drag (and the
 * pressed wheel). It tilts while the map's maxPitch is above 0 and turns
 * only where `turn` is set; touch and keyboard stay MapLibre's.
 */
export function installMouseCamera(map: MapLibreMap, { turn }: { turn: boolean }) {
  const manager = (map as unknown as { _handlerManager?: HandlerManagerLike })._handlerManager;
  if (!manager?._add) return;
  map.dragRotate.disable();
  manager._add("swdMouseCamera", new MouseCameraHandler(map, turn));
}
