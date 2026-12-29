import type { CustomLayerInterface, Map as MapLibreMap } from "maplibre-gl";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { isHidden } from "./mapStyle";
import { bearingOf, sampleTiles, waveReading, windReading, type WaveComponent } from "./fieldSample";
import { GlObjects, overlayState, QuadIndex, screenOf, WEATHER_LAYER } from "./overlayGl";
import type { WaterMask } from "./waterMask";
import { fromBearing, turnAndScale, type TerrainFlowSource } from "../weather-map/terrainFlow";
import { t } from "i18next";
import { TUNING } from "./mapTuning";
import { markOnce, START_MARK } from "./startMarks";

/* ------------------------------------------------------------------------
 * Field arrows for wind AND waves (2026-11-19 spec, density reworked
 * 2026-11-20).
 *
 * Form: a continuous shaft and a filled head of ~35 % of the length, pointing
 * where the wind or the waves GO. Size is a second channel only: the length
 * grows with √value inside 14–24 px. Wind below 2 kn is an open circle; a sea
 * below 0.1 m draws nothing. Missing data draws nothing at all.
 *
 * Density (2026-11-20: "dichter, und der Abstand soll beim Rauszoomen
 * bleiben — kein Neu-Rendern, ein smoother Übergang"): the lattice is a
 * power-of-two hierarchy anchored to the WORLD. The points of the coarse
 * level sit fixed on the map and travel with every pan and pinch; the points
 * of the next finer level, half-way between them, fade in continuously as you
 * zoom in and fade out as you zoom out. Nothing is ever re-laid out, so there
 * is no jump — the on-screen spacing stays between ~32 and ~64 px at every
 * zoom.
 *
 * Time: one step turns and scales each arrow in 200 ms along the shorter way
 * round; scrubbing sets them directly; playback couples the transition to
 * its tempo. While the next step loads the old arrows stay at 50 %.
 * Reduced motion sets everything directly.
 *
 * Stage 2 (2026-12-05): a MapLibre custom layer in the ground map. Every
 * arrow is one quad whose shape (shaft with round caps, filled head, or the
 * calm ring) is drawn as a distance field, so the edges stay as soft as on
 * the former 2D canvas. On the wave map the shader asks the shared water-mask
 * texture whether an arrow sits on the sea — no read-back to the CPU.
 * ---------------------------------------------------------------------- */

export const ARROW_MIN_PX = TUNING.arrowPx.value.min;
export const ARROW_MAX_PX = TUNING.arrowPx.value.max;
export const ARROW_SCALE_TOP_KN = 40;
export const WAVE_SCALE_TOP_M = 4;
export const CALM_KN = 2;
export const FLAT_SEA_M = 0.1;
/** Screen spacing of the coarse level right at its own zoom (2026-11-21:
 *  64 → 84, the lattice covered too much of the map; spacing now ~42–84 px). */
export const LATTICE_PX = TUNING.latticePx.value.wind;
/** Waves get a denser lattice (2026-11-21, "beim Rauszoomen mehr Pfeile"):
 *  32–64 px, so a zoomed-out ocean carries as many arrows as a zoomed-in bay. */
export const WAVE_LATTICE_PX = TUNING.latticePx.value.waves;
const STROKE_PX = 1.5;
const FADE_IN_MS = 140;
const KEY_LEVEL = 22;

export function arrowLengthPx(knots: number): number {
  const share = Math.min(1, Math.sqrt(Math.max(0, knots) / ARROW_SCALE_TOP_KN));
  return ARROW_MIN_PX + (ARROW_MAX_PX - ARROW_MIN_PX) * share;
}
export function waveArrowLengthPx(metres: number): number {
  const share = Math.min(1, Math.sqrt(Math.max(0, metres) / WAVE_SCALE_TOP_M));
  return ARROW_MIN_PX + (ARROW_MAX_PX - ARROW_MIN_PX) * share;
}

/** Signed shortest turn from `from` to `to`, in degrees (−180, 180]. */
export function shortestTurn(from: number, to: number): number {
  const delta = ((((to - from) % 360) + 540) % 360) - 180;
  return delta === -180 ? 180 : delta;
}

/** Opacity of a lattice point at a continuous zoom: points of the coarse
 *  level are always there, the in-between points of the next level fade in
 *  with the fractional part of the zoom (smoothstep, so it never pops). */
export function latticeAlpha(onCoarse: boolean, zoom: number): number {
  if (onCoarse) return 1;
  const f = zoom - Math.floor(zoom);
  return f * f * (3 - 2 * f);
}

export type ArrowTransition = "smooth" | "instant" | { playMs: number };
export type ArrowKind = "wind" | "waves";

interface ArrowState {
  a0: number; a1: number; l0: number; l1: number;
  t0: number; dur: number; born: number; version: number;
  value: number; gust?: number; calm: boolean; period?: number;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const CALM_RADIUS_PX = 3.5;
/** Floats per vertex: centre (2), corner (2), angle, length, alpha, calm. */
const STRIDE = 8;

const VERTEX = `
  attribute vec2 a_center; attribute vec2 a_corner; attribute vec4 a_shape;
  uniform vec2 u_viewport;
  varying vec2 v_local; varying vec4 v_shape; varying vec2 v_center;
  void main(){
    float reach = a_shape.w > 0.5 ? 6.0 : a_shape.y * 0.5 + 2.0;
    vec2 local = a_corner * reach;
    float c = cos(a_shape.x), s = sin(a_shape.x);
    vec2 screen = a_center + vec2(local.x * c - local.y * s, local.x * s + local.y * c);
    vec2 clip = screen / u_viewport * 2.0 - 1.0;
    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
    v_local = local; v_shape = a_shape; v_center = a_center;
  }
`;

const FRAGMENT = `
  precision highp float;
  uniform float u_stroke; uniform float u_ratio; uniform float u_calm;
  uniform sampler2D u_mask; uniform float u_useMask; uniform vec2 u_viewport;
  varying vec2 v_local; varying vec4 v_shape; varying vec2 v_center;
  float segment(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
  float triangle(vec2 p, vec2 p0, vec2 p1, vec2 p2){
    vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
    vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
    vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
    vec2 q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
    vec2 q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
    float s = sign(e0.x * e2.y - e0.y * e2.x);
    vec2 d = min(min(vec2(dot(q0, q0), s * (v0.x * e0.y - v0.y * e0.x)), vec2(dot(q1, q1), s * (v1.x * e1.y - v1.y * e1.x))), vec2(dot(q2, q2), s * (v2.x * e2.y - v2.y * e2.x)));
    return -sqrt(d.x) * sign(d.y);
  }
  void main(){
    // The wave arrows stay on the sea: the mask is white on water.
    if (u_useMask > 0.5 && texture2D(u_mask, v_center / u_viewport).r <= 0.5) discard;
    float d;
    if (v_shape.w > 0.5) {
      d = abs(length(v_local) - u_calm) - u_stroke * 0.5;
    } else {
      float full = v_shape.y, head = full * 0.35;
      float shaft = segment(v_local, vec2(0.0, full * 0.5), vec2(0.0, -full * 0.5 + head * 0.6)) - u_stroke * 0.5;
      float tip = triangle(v_local, vec2(0.0, -full * 0.5), vec2(head * 0.42, -full * 0.5 + head), vec2(-head * 0.42, -full * 0.5 + head));
      d = min(shaft, tip);
    }
    float a = clamp(0.5 - d * u_ratio, 0.0, 1.0) * v_shape.z;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(a);
  }
`;

export class ArrowLayer implements CustomLayerInterface {
  readonly id = WEATHER_LAYER.arrows;
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private gl?: WebGL2RenderingContext;
  private program?: WebGLProgram;
  private buffer?: WebGLBuffer;
  /** Every GL object of this layer (option 46). */
  readonly objects = new GlObjects();
  private readonly index = new QuadIndex(this.objects);
  private vertices = new Float32Array(0);
  private tiles: DecodedFieldTile[] = [];
  private kind: ArrowKind = "wind";
  private component: WaveComponent = "total";
  private version = 0;
  private transition: ArrowTransition = "smooth";
  private loading = false;
  private visible = false;
  private masked = false;
  private readonly arrows = new Map<string, ArrowState>();

  constructor(private readonly map: MapLibreMap, private readonly mask: WaterMask) {}

  setVisible(visible: boolean) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.map.triggerRepaint();
  }

  /** The real coastline: with it, wave arrows reach the coast and never sit
   *  on land; without it (wind) arrows go everywhere. */
  setWaterMask(masked: boolean) {
    if (this.masked === masked) return;
    this.masked = masked;
    this.arrows.clear();
    this.map.triggerRepaint();
  }

  setLoading(loading: boolean) {
    if (this.loading === loading) return;
    this.loading = loading;
    this.map.triggerRepaint();
  }

  private terrain: TerrainFlowSource | null = null;

  /** Terrain response (docs/terrain-flow.md): arrows show what the particles
   *  and the wave colour show. Animation only, never a forecast number. */
  setTerrain(terrain: TerrainFlowSource | null) { this.terrain = terrain; }

  private terrainTimer = 0;
  /** A terrain tile arrived: read the arrows again, at most a few times a second. */
  terrainChanged() {
    if (this.terrainTimer || !this.terrain?.isActive) return;
    this.terrainTimer = window.setTimeout(() => {
      this.terrainTimer = 0;
      this.version += 1;
      this.map.triggerRepaint();
    }, 250);
  }

  setData(tiles: DecodedFieldTile[], kind: ArrowKind, component: WaveComponent, transition: ArrowTransition) {
    if (kind !== this.kind || component !== this.component) this.arrows.clear();
    this.tiles = tiles;
    this.kind = kind;
    this.component = component;
    this.transition = transition;
    this.version += 1;
    this.loading = false;
    this.map.triggerRepaint();
  }

  onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext) {
    if (this.gl === gl && this.program) return;
    this.gl = gl;
    this.objects.attach(gl);
    this.program = this.objects.program(VERTEX, FRAGMENT);
    const buffer = this.objects.buffer();
    if (!buffer) throw new Error(t("map.noArrows"));
    this.buffer = buffer;
  }

  /** The finer level's lattice on screen; `alpha` says how present a point is
   *  at this zoom. Keys are world-absolute, so a point keeps its identity (and
   *  its transition) across every zoom level it is visible at. */
  private lattice(width: number, height: number): Array<{ key: string; x: number; y: number; longitude: number; latitude: number; alpha: number }> {
    const zoom = this.map.getZoom();
    const fine = Math.floor(zoom) + 1;
    const step = (this.kind === "waves" ? WAVE_LATTICE_PX : LATTICE_PX) / (512 * 2 ** fine); // normalised mercator, finer level
    const mx = (lon: number) => (lon + 180) / 360;
    const my = (lat: number) => (1 - Math.asinh(Math.tan((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)) / Math.PI) / 2;
    // All four corners: on a turned map (2026-12-27) two no longer span it.
    const corners = ([[-30, -30], [width + 30, -30], [-30, height + 30], [width + 30, height + 30]] as const).map((corner) => this.map.unproject([corner[0], corner[1]]));
    const xs = corners.map((corner) => mx(corner.lng)), ys = corners.map((corner) => my(corner.lat));
    const x0 = Math.floor(Math.min(...xs) / step), x1 = Math.ceil(Math.max(...xs) / step);
    const y0 = Math.floor(Math.min(...ys) / step), y1 = Math.ceil(Math.max(...ys) / step);
    const points: Array<{ key: string; x: number; y: number; longitude: number; latitude: number; alpha: number }> = [];
    if ((x1 - x0) * (y1 - y0) > 6000) return points;
    const fade = latticeAlpha(false, zoom);
    const shift = 2 ** (KEY_LEVEL - fine);
    for (let j = y0; j <= y1; j += 1) {
      for (let i = x0; i <= x1; i += 1) {
        const onCoarse = (i & 1) === 0 && (j & 1) === 0;
        const alpha = onCoarse ? 1 : fade;
        if (alpha <= 0.01) continue;
        const nx = i * step, ny = j * step;
        const longitude = nx * 360 - 180;
        const latitude = (Math.atan(Math.sinh(Math.PI * (1 - 2 * ny))) * 180) / Math.PI;
        if (isHidden(this.map, longitude, latitude)) continue;
        const p = this.map.project([longitude, latitude]);
        if (p.x < -30 || p.y < -30 || p.x > width + 30 || p.y > height + 30) continue;
        points.push({ key: `${i * shift}:${j * shift}`, x: p.x, y: p.y, longitude, latitude, alpha });
      }
    }
    return points;
  }

  private read(longitude: number, latitude: number) {
    const values = sampleTiles(this.tiles, longitude, latitude);
    if (this.kind === "wind") {
      let wind = windReading(values);
      if (!wind) return null;
      if (this.terrain?.isActive) {
        const flow = this.terrain.wind(longitude, latitude, fromBearing(wind.u, wind.v));
        const [u, v] = turnAndScale(wind.u, wind.v, flow.turnDeg, flow.speed);
        wind = { ...wind, u, v, knots: wind.knots * flow.speed, gustKnots: wind.gustKnots };
      }
      return { bearing: bearingOf(wind.u, wind.v), length: arrowLengthPx(wind.knots), value: wind.knots, gust: wind.gustKnots, calm: wind.knots < CALM_KN, hidden: false, period: undefined };
    }
    let wave = waveReading(this.masked ? sampleTiles(this.tiles, longitude, latitude, true) : values, this.component);
    if (!wave) return null;
    if (this.terrain?.isActive) wave = { ...wave, height: wave.height * this.terrain.waves(longitude, latitude, (bearingOf(wave.dx, wave.dy) + 180) % 360) };
    return { bearing: bearingOf(wave.dx, wave.dy), length: waveArrowLengthPx(wave.height), value: wave.height, gust: undefined, calm: false, hidden: wave.height < FLAT_SEA_M, period: wave.period };
  }

  render(gl: WebGL2RenderingContext) {
    const program = this.program;
    if (!program || !this.buffer || !this.visible || !this.tiles.length) return;
    const now = performance.now();
    const { width, height, ratio } = screenOf(this.map, gl);
    const still = reducedMotion();
    const duration = still || this.transition === "instant" ? 0 : this.transition === "smooth" ? 200 : Math.max(0, this.transition.playMs * 0.85);
    let animating = false;
    const seen = new Set<string>();
    const lattice = this.lattice(width, height);
    if (this.vertices.length < lattice.length * STRIDE * 4) this.vertices = new Float32Array(lattice.length * STRIDE * 4);
    const out = this.vertices;
    let quads = 0;
    const bearing = this.map.getBearing();
    for (const point of lattice) {
      seen.add(point.key);
      let state = this.arrows.get(point.key);
      if (!state || state.version !== this.version) {
        const reading = this.read(point.longitude, point.latitude);
        if (!reading || reading.hidden) { this.arrows.delete(point.key); continue; }
        if (!state) {
          state = { a0: reading.bearing, a1: reading.bearing, l0: reading.length, l1: reading.length, t0: now, dur: 0, born: now, version: this.version, value: reading.value, gust: reading.gust, calm: reading.calm, period: reading.period };
        } else {
          const current = this.current(state, now);
          Object.assign(state, { a0: current.angle, a1: reading.bearing, l0: current.length, l1: reading.length, t0: now, dur: duration, version: this.version, value: reading.value, gust: reading.gust, calm: reading.calm, period: reading.period });
        }
        this.arrows.set(point.key, state);
      }
      const { angle, length, done } = this.current(state, now);
      const fade = still ? 1 : Math.min(1, (now - state.born) / FADE_IN_MS);
      if (!done || fade < 1) animating = true;
      // Plain white, no halo (2026-11-20); half strength while the next step loads.
      const alpha = (this.loading ? 0.5 : 0.92) * fade * point.alpha;
      // Drawn on the screen: a turned map (2026-12-27) turns the arrows with it.
      const radians = ((angle - bearing) * Math.PI) / 180;
      let o = quads * STRIDE * 4;
      for (const [cx, cy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        out[o++] = point.x; out[o++] = point.y; out[o++] = cx; out[o++] = cy;
        out[o++] = radians; out[o++] = length; out[o++] = alpha; out[o++] = state.calm ? 1 : 0;
      }
      quads += 1;
    }
    if (this.arrows.size > 8000) for (const key of this.arrows.keys()) if (!seen.has(key)) this.arrows.delete(key);
    if (animating) this.map.triggerRepaint();
    if (!quads) return;

    overlayState(gl);
    gl.useProgram(program);
    const masked = this.kind === "waves" && this.masked && this.mask.bind(gl, 1);
    gl.uniform2f(gl.getUniformLocation(program, "u_viewport"), width, height);
    gl.uniform1f(gl.getUniformLocation(program, "u_stroke"), STROKE_PX);
    gl.uniform1f(gl.getUniformLocation(program, "u_ratio"), ratio);
    gl.uniform1f(gl.getUniformLocation(program, "u_calm"), CALM_RADIUS_PX);
    gl.uniform1f(gl.getUniformLocation(program, "u_useMask"), masked ? 1 : 0);
    gl.uniform1i(gl.getUniformLocation(program, "u_mask"), 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, quads * STRIDE * 4), gl.STREAM_DRAW);
    const center = gl.getAttribLocation(program, "a_center");
    const corner = gl.getAttribLocation(program, "a_corner");
    const shape = gl.getAttribLocation(program, "a_shape");
    for (const location of [center, corner, shape]) gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(center, 2, gl.FLOAT, false, STRIDE * 4, 0);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, STRIDE * 4, 8);
    gl.vertexAttribPointer(shape, 4, gl.FLOAT, false, STRIDE * 4, 16);
    this.index.bind(gl, quads);
    gl.drawElements(gl.TRIANGLES, quads * 6, gl.UNSIGNED_INT, 0);
    markOnce(START_MARK.weather);
    for (const location of [center, corner, shape]) gl.disableVertexAttribArray(location);
  }

  private current(state: ArrowState, now: number) {
    const progress = state.dur > 0 ? Math.min(1, (now - state.t0) / state.dur) : 1;
    const eased = 1 - (1 - progress) ** 3;
    return { angle: state.a0 + shortestTurn(state.a0, state.a1) * eased, length: state.l0 + (state.l1 - state.l0) * eased, done: progress >= 1 };
  }

  /** The WebGL context was lost (option 1, 2026-12-28): its objects died with
   *  it. Forget them without deleting, so the next onAdd builds them anew. */
  contextLost() { this.release(false); }

  destroy() {
    window.clearTimeout(this.terrainTimer);
    this.terrainTimer = 0;
    this.release(true);
  }

  private release(free: boolean) {
    this.objects.release(free);
    this.index.forget();
    this.gl = undefined;
    this.program = undefined;
    this.buffer = undefined;
  }
}
