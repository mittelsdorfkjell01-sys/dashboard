import type { CustomLayerInterface, Map as MapLibreMap } from "maplibre-gl";
import type { FieldSource } from "../weather-map/FieldSource";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { isHidden } from "./mapStyle";
import { advectionPxPerSecond, mercatorStretch, metresPerPixel } from "../weather-map/WindAnimationLayer";
import { linkProgram, overlayState, QuadIndex, screenOf, WEATHER_LAYER } from "./overlayGl";
import { t } from "i18next";

/* ------------------------------------------------------------------------
 * Wind particles (2026-11-20, after the reference image): thin white streaks
 * with fading tails, so the field reads as moving air. Speed and its zoom
 * compression are the shared, documented tuning
 * (weather-map/WindAnimationLayer.ts) — density and tails are this map's own.
 *
 * 2026-11-21 ("Halo-Effekt, besonders beim Rauszoomen"): the tails used to
 * fade by painting a translucent `destination-out` over the canvas each
 * frame. With 8-bit alpha that never reaches zero — every streak left a
 * ~5 % residue that built up into a grey veil over the whole map. Now every
 * particle remembers its last positions and the canvas is CLEARED and redrawn
 * each frame: the tail is geometry, not leftover pixels, so nothing lingers.
 * Density came down at the same time so the base map stays readable.
 *
 * Stage 2 (2026-12-05): a MapLibre custom layer in the ground map. The
 * streaks are quads with an antialiased edge, drawn in one call per frame;
 * the map repaints itself while they run. Same widths, opacities and tails
 * as the former 2D canvas.
 * ---------------------------------------------------------------------- */

const AREA_PER_PARTICLE = 520;
const MAX_PARTICLES = 1800;
const MIN_PARTICLES = 250;
const MAX_AGE_S = 5;
/** Positions kept per particle = tail length in frames. */
const TRAIL_POINTS = 22;
/** Tail opacity steps, head first (one stroke call per step). */
const TAIL_ALPHA = [0.85, 0.6, 0.4, 0.24, 0.12];

interface Particle {
  /** Flattened [x0, y0, x1, y1, …], oldest first, newest last. */
  trail: number[];
  age: number;
  /** Past its age: stops moving, its tail drains away, then it reseeds. */
  dying: boolean;
}

/** Slower than this per frame (~30 fps), the streaks pause between frames. */
const SLOW_FRAME_MS = 34;
const MAX_PAUSE_MS = 400;
/** Every streak segment is a quad this much wider than the line, for the edge. */
const EDGE_PX = 1;

export class ParticleLayer implements CustomLayerInterface {
  readonly id = WEATHER_LAYER.particles;
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private gl?: WebGL2RenderingContext;
  private program?: WebGLProgram;
  private buffer?: WebGLBuffer;
  private readonly index = new QuadIndex();
  private vertices = new Float32Array(0);
  private particles: Particle[] = [];
  private tiles: DecodedFieldTile[] = [];
  private source: FieldSource | null = null;
  private running = false;
  private last = 0;
  private dark = false;
  private width = 0;
  private height = 0;
  private readonly onMove = () => this.reseed();
  /** Frame pacing: when the last frame began, whether it drew streaks, and
   *  the pending delayed repaint. */
  private frameStart = 0;
  private previousStart = 0;
  private pause = 0;
  private drew = false;
  private timer = 0;
  /** Since stage 2 every streak frame redraws the whole map. Where the map
   *  cannot keep up (below ~30 fps: software rendering in CI, weak GPUs),
   *  the next frame waits twice as long as a frame takes, so taps and
   *  scrolling keep two thirds of the time. A frame's real cost is the gap between two frames
   *  minus the pause put in — the drawing itself runs in the GPU process,
   *  where the main thread cannot time it (2026-12-06). At 60 or 120 Hz
   *  nothing waits. */
  private readonly onRendered = () => {
    if (!this.drew) return;
    this.drew = false;
    const start = this.frameStart;
    const cost = start && this.previousStart ? Math.max(performance.now() - start, start - this.previousStart - this.pause) : 0;
    this.previousStart = start;
    this.frameStart = 0;
    this.pause = 0;
    if (!this.running || this.timer) return;
    if (cost <= SLOW_FRAME_MS) { this.map.triggerRepaint(); return; }
    this.pause = Math.min(MAX_PAUSE_MS, cost * 2);
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      if (this.running) this.map.triggerRepaint();
      else this.pause = 0;
    }, this.pause);
  };

  constructor(private readonly map: MapLibreMap) {
    map.on("move", this.onMove);
    map.on("render", this.onRendered);
  }

  /** Called early in every frame (MapLibre's offscreen pass): the frame's start. */
  prerender() { this.frameStart = performance.now(); }

  setDark(dark: boolean) { this.dark = dark; }

  setData(source: FieldSource | null, tiles: DecodedFieldTile[]) {
    this.source = source;
    this.tiles = tiles;
    if (this.running) this.map.triggerRepaint();
  }

  setRunning(running: boolean) {
    if (running === this.running) return;
    this.running = running;
    this.last = 0;
    this.previousStart = 0;
    this.pause = 0;
    this.map.triggerRepaint();
  }

  onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext) {
    if (this.gl === gl && this.program) return;
    this.gl = gl;
    this.program = linkProgram(gl, `
      attribute vec2 a_pos; attribute vec2 a_edge; uniform vec2 u_viewport; varying vec2 v_edge;
      void main(){ vec2 c = a_pos / u_viewport * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, 0.0, 1.0); v_edge = a_edge; }
    `, `
      precision mediump float; uniform float u_half; uniform float u_ratio; varying vec2 v_edge;
      void main(){ float cover = clamp(0.5 - (abs(v_edge.x) - u_half) * u_ratio, 0.0, 1.0); gl_FragColor = vec4(cover * v_edge.y); }
    `);
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error(t("map.noAnimation"));
    this.buffer = buffer;
  }

  /** Screen-space trails belong to the old camera: drop them on a move. */
  private reseed() {
    for (const particle of this.particles) this.seed(particle, this.width, this.height, true);
  }

  private seed(particle: Particle, width: number, height: number, spreadAge = false) {
    particle.trail = [Math.random() * width, Math.random() * height];
    particle.age = spreadAge ? Math.random() * MAX_AGE_S * 0.8 : 0;
    particle.dying = false;
  }

  render(gl: WebGL2RenderingContext) {
    const source = this.source;
    if (!this.running || !source || !this.tiles.length || !this.program || !this.buffer) { this.last = 0; this.previousStart = 0; return; }
    // The next frame is asked for once this one is on screen (onRendered).
    this.drew = true;
    const now = performance.now();
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    const { width, height, ratio } = screenOf(this.map, gl);
    if (width !== this.width || height !== this.height) { this.width = width; this.height = height; this.reseed(); }

    const target = Math.max(MIN_PARTICLES, Math.min(MAX_PARTICLES, Math.floor((width * height) / AREA_PER_PARTICLE)));
    while (this.particles.length < target) {
      const particle: Particle = { trail: [], age: 0, dying: false };
      this.seed(particle, width, height, true);
      this.particles.push(particle);
    }
    if (this.particles.length > target) this.particles.length = target;

    const centreLatitude = this.map.getCenter().lat;
    const pxPerMs = advectionPxPerSecond(metresPerPixel(this.map.getZoom(), centreLatitude));
    const span = TRAIL_POINTS - 1;
    const base = this.dark ? 0.8 : 0.92;
    const half = (this.dark ? 1.05 : 1.2) / 2;
    const reach = half + EDGE_PX;
    const needed = this.particles.length * span * 16;
    if (this.vertices.length < needed) this.vertices = new Float32Array(needed);
    const out = this.vertices;
    let quads = 0;

    for (const particle of this.particles) {
      const trail = particle.trail;
      if (particle.dying) {
        trail.splice(0, 2);
        if (trail.length < 4) { this.seed(particle, width, height); continue; }
      } else {
        particle.age += dt;
        const x = trail[trail.length - 2], y = trail[trail.length - 1];
        const at = this.map.unproject([x, y]);
        // On the globe a screen point can lie off the planet or behind it.
        if (isHidden(this.map, at.lng, at.lat)) { this.seed(particle, width, height); continue; }
        const wind = source.sample(this.tiles, at.lng, at.lat);
        if (!wind) { this.seed(particle, width, height); continue; }
        const step = pxPerMs * mercatorStretch(at.lat, centreLatitude) * dt;
        const nx = x + wind.u * step, ny = y - wind.v * step;
        trail.push(nx, ny);
        if (trail.length > TRAIL_POINTS * 2) trail.splice(0, 2);
        if (particle.age > MAX_AGE_S || nx < 0 || ny < 0 || nx > width || ny > height) particle.dying = true;
      }
      // Segment k joins point k and k+1; its distance from the head picks
      // the opacity step, so the tail fades towards its end.
      const points = trail.length / 2;
      for (let k = 0; k < points - 1; k += 1) {
        const x0 = trail[k * 2], y0 = trail[k * 2 + 1], x1 = trail[k * 2 + 2], y1 = trail[k * 2 + 3];
        const length = Math.hypot(x1 - x0, y1 - y0);
        if (length < 1e-3) continue;
        const fromHead = points - 2 - k;
        const alpha = TAIL_ALPHA[Math.min(TAIL_ALPHA.length - 1, Math.floor((fromHead * TAIL_ALPHA.length) / span))] * base;
        const nx = (-(y1 - y0) / length) * reach, ny = ((x1 - x0) / length) * reach;
        let o = quads * 16;
        out[o++] = x0 + nx; out[o++] = y0 + ny; out[o++] = reach; out[o++] = alpha;
        out[o++] = x0 - nx; out[o++] = y0 - ny; out[o++] = -reach; out[o++] = alpha;
        out[o++] = x1 + nx; out[o++] = y1 + ny; out[o++] = reach; out[o++] = alpha;
        out[o++] = x1 - nx; out[o++] = y1 - ny; out[o++] = -reach; out[o] = alpha;
        quads += 1;
      }
    }
    if (!quads) return;

    overlayState(gl);
    const program = this.program;
    gl.useProgram(program);
    gl.uniform2f(gl.getUniformLocation(program, "u_viewport"), width, height);
    gl.uniform1f(gl.getUniformLocation(program, "u_half"), half);
    gl.uniform1f(gl.getUniformLocation(program, "u_ratio"), ratio);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, quads * 16), gl.STREAM_DRAW);
    const position = gl.getAttribLocation(program, "a_pos");
    const edge = gl.getAttribLocation(program, "a_edge");
    gl.enableVertexAttribArray(position);
    gl.enableVertexAttribArray(edge);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(edge, 2, gl.FLOAT, false, 16, 8);
    this.index.bind(gl, quads);
    gl.drawElements(gl.TRIANGLES, quads * 6, gl.UNSIGNED_INT, 0);
    gl.disableVertexAttribArray(position);
    gl.disableVertexAttribArray(edge);
  }

  destroy() {
    window.clearTimeout(this.timer);
    this.timer = 0;
    this.map.off("move", this.onMove);
    this.map.off("render", this.onRendered);
    const gl = this.gl;
    if (!gl) return;
    this.index.destroy(gl);
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.program) gl.deleteProgram(this.program);
    this.gl = undefined;
    this.program = undefined;
    this.buffer = undefined;
  }
}
