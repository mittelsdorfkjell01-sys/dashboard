import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import type { FieldSource } from "../weather-map/FieldSource";
import { fromBearing, turnAndScale, type TerrainFlowSource } from "../weather-map/terrainFlow";
import { aroundHouses, emptyHouseFlow, type BuildingField } from "../lib/buildings/buildingFlow";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { isHidden } from "./mapStyle";
import { advectionPxPerSecond, mercatorStretch, metresPerPixel } from "../weather-map/WindAnimationLayer";
import { linkProgram, overlayState, QuadIndex, screenOf, WEATHER_LAYER } from "./overlayGl";
import { windRgb, type RGB } from "./fieldColors";
import { MS_TO_KN } from "./fieldSample";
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
 *
 * Terrain (2026-12-26, docs/terrain-flow.md): on the flat map the trails live
 * on the GROUND (web-mercator + height) and are projected each frame with the
 * map's own matrix, so they stay on the terrain when the view is tilted and
 * keep their place while the map pans. Where terrain response tiles are
 * loaded, each step turns and scales the model wind the way the hills do, and
 * in a lee the streaks waver and live shorter. Only the animation — never a
 * forecast number. The globe keeps the screen-space trails.
 *
 * 2026-12-27 (tf2, docs/terrain-flow.md + docs/buildings-3d.md): over the sea
 * in a lee the wavering becomes a vortex street ("Insel C Wirbelstraße"):
 * one travelling, alternating sway shared by neighbouring streaks instead of
 * each streak's own. Near houses (zoom 15+) the streaks go round them and
 * slow down in their wake (lib/buildings/buildingFlow.ts).
 *
 * Coloured streaks (2026-12-28, user's pick in the draft "Meeresboden:
 * Neigung, Windstriche, Farben"): with the colour field off — the default
 * since then — the map stays as it is and each streak carries the wind
 * colour of the model's speed at its head (fieldColors.windRgb), thinner and
 * fainter, and 1.2× as dense. Length, life and speed are unchanged. With the
 * field on, the streaks stay white over it as before.
 *
 * 2026-12-28 (the user's pictures of the tilted Meeresboden):
 * - the streaks float lower close in (12 m far out, 3 m from zoom 15.5):
 *   seen at a tilt, a streak 12 m up sits ~25 m beyond the ground under it,
 *   so the flow round a house showed BEHIND the house;
 * - tilted, houses and hills hide the streaks behind them (depth test
 *   against MapLibre's own depth, "3d" layer);
 * - no corners: a streak turns and slows with the terrain over a third of a
 *   second instead of at once (the response tiles are ~195 m cells, read
 *   bilinear: their kinks showed as corners), and it sinks behind a ridge
 *   over half a second instead of dropping with the ground;
 * - zooming out thins the streaks out smoothly: those started closer in
 *   than the view is now fade out by chance, as many as the view grew (4×
 *   per zoom level), instead of leaving a dense knot until they die;
 * - houses shed vortices: the sway behind them is the place's, shared by
 *   neighbouring streaks (lib/buildings/buildingFlow.ts).
 * ---------------------------------------------------------------------- */

const AREA_PER_PARTICLE = 520;
const MAX_PARTICLES = 1800;
/** Coloured streaks: denser, thinner, fainter (the user's draft values, 2026-12-28). */
const COLOURED = { density: 1.2, widthPx: 0.8, opacity: 0.52 };
/** Floats per vertex: position, edge, alpha, colour, depth. */
const VERTEX = 8;
const MIN_PARTICLES = 250;
const MAX_AGE_S = 5;
/** Positions kept per particle = tail length in frames. */
const TRAIL_POINTS = 22;
/** Tail opacity steps, head first (one stroke call per step). */
const TAIL_ALPHA = [0.85, 0.6, 0.4, 0.24, 0.12];

/** Floats per trail point: world mode [mercX, mercY, metres], screen mode [x, y, 0]. */
const STRIDE = 3;
/** Streaks float this high over the ground when tilted, so hills do not swallow them: 12 m far
 *  out, 3 m close in (from zoom 15.5), so they flow round houses at the houses' height. */
const LIFT_FAR_M = 12;
const LIFT_NEAR_M = 3;
export function liftAt(zoom: number): number {
  const t = Math.max(0, Math.min(1, (zoom - 13) / 2.5));
  return LIFT_FAR_M + (LIFT_NEAR_M - LIFT_FAR_M) * t;
}
/** The terrain's turn and slowing reach a streak over this time (s), so its path has no corners. */
const TERRAIN_EASE_S = 0.33;
/** Behind a ridge a streak sinks to the ground over this time (s); it rises at once. */
const SINK_EASE_S = 0.5;
/** Zooming out by this much (levels) before streaks started closer in begin to thin out. */
const THIN_FROM = 0.1;
/** In a full lee: how far the streak wavers (degrees), how much its speed varies, how much shorter it lives. */
const LEE_WAVER_DEG = 38;
const LEE_SPEED_VARIATION = 0.35;
const LEE_SHORTER_LIFE = 0.45;
/** Vortex street over the sea: sway (degrees), wavelength along the wind and across (metres), drift speed (m/s). */
const STREET_SWAY_DEG = 34;
const STREET_WAVELENGTH_M = 1400;
const STREET_ACROSS_M = 900;
const STREET_DRIFT = 0.6;
const EARTH_M = 40_075_016.686;
/** A new streak tries this often not to start inside a house. */
const SEED_TRIES = 4;

interface Particle {
  /** Flattened points (STRIDE floats each), oldest first, newest last. */
  trail: number[];
  age: number;
  /** Past its age: stops moving, its tail drains away, then it reseeds. */
  dying: boolean;
  /** Per-particle phase of the lee wavering, so neighbours do not move in step. */
  phase: number;
  /** Its colour (0–1 RGB) from the model's wind at its head; white until sampled. */
  colour?: RGB;
  /** Map zoom when it started, and its draw (0–1): zooming out past it thins it out. */
  zoom: number;
  rank: number;
  /** The terrain's turn (degrees) and speed factor, eased; NaN until first read. */
  turn: number;
  speed: number;
}

const WHITE: RGB = [1, 1, 1];

function latitudeOf(mercY: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - 2 * mercY))) * 180) / Math.PI;
}

function mercatorY(latitude: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, latitude));
  return (1 - Math.asinh(Math.tan((clamped * Math.PI) / 180)) / Math.PI) / 2;
}

/** Slower than this per frame (~30 fps), the streaks pause between frames. */
const SLOW_FRAME_MS = 34;
const MAX_PAUSE_MS = 400;
/** Every streak segment is a quad this much wider than the line, for the edge. */
const EDGE_PX = 1;

export class ParticleLayer implements CustomLayerInterface {
  readonly id = WEATHER_LAYER.particles;
  readonly type = "custom" as const;
  /** "3d": MapLibre keeps its depth (terrain, houses) for us; render() tests against it only when tilted. */
  readonly renderingMode = "3d" as const;
  private gl?: WebGL2RenderingContext;
  private program?: WebGLProgram;
  private buffer?: WebGLBuffer;
  private readonly index = new QuadIndex();
  private vertices = new Float32Array(0);
  private particles: Particle[] = [];
  private tiles: DecodedFieldTile[] = [];
  private source: FieldSource | null = null;
  private terrain: TerrainFlowSource | null = null;
  private houses: BuildingField | null = null;
  private readonly houseFlow = emptyHouseFlow();
  private lift = LIFT_FAR_M;
  /** How far (mercator) a 1 m/s streak has moved since the start, for the travelling vortices. */
  private travelled = 0;
  /** World (ground) trails on the flat map, screen trails on the globe. */
  private world = true;
  private projected = new Float64Array(0);
  /** Clip depth of each trail point this frame. */
  private depths = new Float64Array(0);
  private running = false;
  private last = 0;
  private dark = false;
  private coloured = true;
  private width = 0;
  private height = 0;
  // Screen trails belong to the old camera; ground trails stay where they are.
  private readonly onMove = () => { if (!this.world) this.reseed(); };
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

  /** Streaks in the wind colours (colour field off) or white (over the field). */
  setColoured(coloured: boolean) { this.coloured = coloured; }

  /** Terrain response for the particles, or null for the raw field. */
  setTerrain(terrain: TerrainFlowSource | null) { this.terrain = terrain; }

  /** Houses the streaks flow round (zoom 15+), or null. */
  setHouses(houses: BuildingField | null) { this.houses = houses; }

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
      attribute vec2 a_pos; attribute vec2 a_edge; attribute vec3 a_colour; attribute float a_depth; uniform vec2 u_viewport; uniform float u_depth; varying vec2 v_edge; varying vec3 v_colour;
      void main(){ vec2 c = a_pos / u_viewport * 2.0 - 1.0; gl_Position = vec4(c.x, -c.y, u_depth > 0.5 ? clamp(a_depth, -1.0, 1.0) : 0.0, 1.0); v_edge = a_edge; v_colour = a_colour; }
    `, `
      precision mediump float; uniform float u_half; uniform float u_ratio; varying vec2 v_edge; varying vec3 v_colour;
      void main(){ float cover = clamp(0.5 - (abs(v_edge.x) - u_half) * u_ratio, 0.0, 1.0) * v_edge.y; gl_FragColor = vec4(v_colour * cover, cover); }
    `);
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error(t("map.noAnimation"));
    this.buffer = buffer;
  }

  private reseed() {
    for (const particle of this.particles) this.seed(particle, this.width, this.height, true);
  }

  private elevation(longitude: number, latitude: number): number {
    if (!this.map.getTerrain()) return 0;
    return (this.map.queryTerrainElevation([longitude, latitude]) ?? 0) + this.lift;
  }

  private seed(particle: Particle, width: number, height: number, spreadAge = false) {
    const sx = Math.random() * width, sy = Math.random() * height;
    if (this.world) {
      let at = this.map.unproject([sx, sy]);
      for (let k = 1; k < SEED_TRIES && this.houses && aroundHouses(this.houses, (at.lng + 180) / 360, mercatorY(at.lat), 1, 0, this.houseFlow).inside; k += 1) {
        at = this.map.unproject([Math.random() * width, Math.random() * height]);
      }
      particle.trail = [(at.lng + 180) / 360, mercatorY(at.lat), this.elevation(at.lng, at.lat)];
    } else {
      particle.trail = [sx, sy, 0];
    }
    particle.age = spreadAge ? Math.random() * MAX_AGE_S * 0.8 : 0;
    particle.dying = false;
    particle.phase = Math.random() * Math.PI * 2;
    particle.zoom = this.map.getZoom();
    particle.rank = Math.random();
    particle.turn = Number.NaN;
    particle.speed = 1;
  }

  render(gl: WebGL2RenderingContext, options?: CustomRenderMethodInput) {
    const source = this.source;
    if (!this.running || !source || !this.tiles.length || !this.program || !this.buffer) { this.last = 0; this.previousStart = 0; return; }
    // The next frame is asked for once this one is on screen (onRendered).
    this.drew = true;
    const now = performance.now();
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    const { width, height, ratio } = screenOf(this.map, gl);
    const matrix = options?.modelViewProjectionMatrix;
    const world = this.map.getProjection()?.type !== "globe" && Boolean(matrix);
    const resized = width !== this.width || height !== this.height;
    this.width = width; this.height = height;
    if (resized || world !== this.world) { this.world = world; this.reseed(); }
    const zoom = this.map.getZoom();
    this.terrain?.setMapZoom(zoom);
    this.lift = liftAt(zoom);

    const coloured = this.coloured;
    const density = coloured ? COLOURED.density : 1;
    const target = Math.max(MIN_PARTICLES, Math.min(MAX_PARTICLES * density, Math.floor((width * height * density) / AREA_PER_PARTICLE)));
    while (this.particles.length < target) {
      const particle: Particle = { trail: [], age: 0, dying: false, phase: 0, zoom, rank: 0, turn: Number.NaN, speed: 1 };
      this.seed(particle, width, height, true);
      this.particles.push(particle);
    }
    if (this.particles.length > target) this.particles.length = target;

    const centreLatitude = this.map.getCenter().lat;
    const pxPerMs = advectionPxPerSecond(metresPerPixel(this.map.getZoom(), centreLatitude));
    // One screen pixel (flat, at the camera's zoom) in mercator units.
    const perPixel = 1 / (512 * 2 ** zoom);
    this.travelled += pxPerMs * perPixel * dt;
    const ease = 1 - Math.exp(-dt / TERRAIN_EASE_S);
    const sink = 1 - Math.exp(-dt / SINK_EASE_S);
    const depthTest = world && Boolean(this.map.getTerrain());
    const terrain = this.terrain;
    const span = TRAIL_POINTS - 1;
    const base = coloured ? COLOURED.opacity : this.dark ? 0.8 : 0.92;
    const half = (coloured ? COLOURED.widthPx : this.dark ? 1.05 : 1.2) / 2;
    const reach = half + EDGE_PX;
    const needed = this.particles.length * span * 4 * VERTEX;
    if (this.vertices.length < needed) this.vertices = new Float32Array(needed);
    if (this.projected.length < TRAIL_POINTS * 3) this.projected = new Float64Array(TRAIL_POINTS * 3);
    const out = this.vertices;
    const screen = this.projected;
    let quads = 0;

    // Ground point → CSS pixels with the frame's matrix (world pixels, metres).
    const worldSize = 1 / perPixel;
    const depths = this.depths.length >= TRAIL_POINTS ? this.depths : (this.depths = new Float64Array(TRAIL_POINTS));
    const project = (mx: number, my: number, z: number, slot: number) => {
      const m = matrix!;
      const wx = mx * worldSize, wy = my * worldSize;
      const w = m[3] * wx + m[7] * wy + m[11] * z + m[15];
      if (!(w > 1e-9)) { screen[slot + 2] = 0; return false; }
      screen[slot] = ((m[0] * wx + m[4] * wy + m[8] * z + m[12]) / w + 1) * 0.5 * width;
      screen[slot + 1] = (1 - (m[1] * wx + m[5] * wy + m[9] * z + m[13]) / w) * 0.5 * height;
      screen[slot + 2] = 1;
      depths[slot / 3] = (m[2] * wx + m[6] * wy + m[10] * z + m[14]) / w;
      return true;
    };

    for (const particle of this.particles) {
      const trail = particle.trail;
      // Zoomed out past where it started: thinned out by chance, as many as the view grew.
      if (!particle.dying && particle.zoom - zoom > THIN_FROM && particle.rank > 4 ** (zoom - particle.zoom)) particle.dying = true;
      if (particle.dying) {
        trail.splice(0, STRIDE);
        if (trail.length < STRIDE * 2) { this.seed(particle, width, height); continue; }
      } else {
        particle.age += dt;
        const end = trail.length - STRIDE;
        const hx = trail[end], hy = trail[end + 1];
        let longitude: number, latitude: number;
        if (world) { longitude = hx * 360 - 180; latitude = latitudeOf(hy); } else {
          const at = this.map.unproject([hx, hy]);
          longitude = at.lng; latitude = at.lat;
        }
        // On the globe a screen point can lie off the planet or behind it.
        if (!world && isHidden(this.map, longitude, latitude)) { this.seed(particle, width, height); continue; }
        const wind = source.sample(this.tiles, longitude, latitude);
        if (!wind) { this.seed(particle, width, height); continue; }
        // The colour shows the forecast at the head, never the terrain's animation.
        if (coloured) particle.colour = windRgb(Math.hypot(wind.u, wind.v) * MS_TO_KN).map((c) => c / 255) as RGB;
        let u = wind.u, v = wind.v, turbulence = 0;
        if (terrain?.isActive) {
          const flow = terrain.wind(longitude, latitude, fromBearing(u, v));
          turbulence = flow.turbulence;
          let turn = flow.turnDeg, speed = flow.speed;
          if (turbulence > 0) {
            // Two slow sines per particle: wavering, not flicker.
            const t = particle.age + particle.phase;
            const wobble = Math.sin(t * 2.1 + particle.phase) * 0.6 + Math.sin(t * 5.3 + particle.phase * 1.7) * 0.4;
            // Over the sea the sway is the place's, not the streak's: a vortex street.
            const sea = world ? flow.sea : 0;
            let street = 0;
            if (sea > 0) {
              const metres = EARTH_M * Math.cos((latitude * Math.PI) / 180);
              const length = Math.hypot(u, v) || 1;
              const east = hx * metres, north = -hy * metres;
              const along = (east * u + north * v) / length, across = (-east * v + north * u) / length;
              const phase = (2 * Math.PI * (along - now * 0.001 * STREET_DRIFT * length)) / STREET_WAVELENGTH_M;
              street = Math.sin(phase) * Math.cos((2 * Math.PI * across) / STREET_ACROSS_M) * STREET_SWAY_DEG;
            }
            turn += ((1 - sea) * wobble * LEE_WAVER_DEG + street) * turbulence;
            speed *= 1 + Math.sin(t * 3.7 + particle.phase * 0.5) * LEE_SPEED_VARIATION * turbulence * (1 - 0.5 * sea);
          }
          // Eased: the terrain's cells meet in kinks, a streak must not.
          if (Number.isNaN(particle.turn)) { particle.turn = turn; particle.speed = speed; }
          else {
            let delta = turn - particle.turn;
            delta -= 360 * Math.round(delta / 360);
            particle.turn += delta * ease;
            particle.speed += (speed - particle.speed) * ease;
          }
          [u, v] = turnAndScale(u, v, particle.turn, particle.speed);
        }
        const houses = world ? this.houses : null;
        if (houses) {
          const flow = aroundHouses(houses, hx, hy, u, v, this.houseFlow, this.travelled * Math.hypot(u, v));
          if (flow.inside) { this.seed(particle, width, height); continue; }
          if (flow.turbulence > 0 || flow.sway) {
            // The shed vortices (shared) and a little of the streak's own wavering.
            const t = particle.age + particle.phase;
            const wobble = Math.sin(t * 2.9 + particle.phase) * 0.6 + Math.sin(t * 6.1 + particle.phase * 1.3) * 0.4;
            [u, v] = turnAndScale(flow.u, flow.v, flow.sway + wobble * 0.35 * LEE_WAVER_DEG * flow.turbulence, 1);
          } else { u = flow.u; v = flow.v; }
          turbulence = Math.max(turbulence, flow.turbulence);
        }
        const step = pxPerMs * mercatorStretch(latitude, centreLatitude) * dt;
        if (world) {
          const nx = hx + u * step * perPixel, ny = hy - v * step * perPixel;
          // Rises with the ground at once, sinks behind a ridge smoothly.
          const ground = this.elevation(nx * 360 - 180, latitudeOf(ny)), was = trail[end + 2];
          trail.push(nx, ny, ground >= was || !Number.isFinite(was) ? ground : was + (ground - was) * sink);
        } else {
          trail.push(hx + u * step, hy - v * step, 0);
        }
        if (trail.length > TRAIL_POINTS * STRIDE) trail.splice(0, STRIDE);
        if (particle.age > MAX_AGE_S * (1 - LEE_SHORTER_LIFE * turbulence)) particle.dying = true;
      }
      // Every point on screen; the head off screen ends the particle.
      const points = trail.length / STRIDE;
      for (let k = 0; k < points; k += 1) {
        const i = k * STRIDE, slot = k * 3;
        if (world) project(trail[i], trail[i + 1], trail[i + 2], slot);
        else { screen[slot] = trail[i]; screen[slot + 1] = trail[i + 1]; screen[slot + 2] = 1; }
      }
      const head = (points - 1) * 3;
      if (!particle.dying && (!screen[head + 2] || screen[head] < 0 || screen[head + 1] < 0 || screen[head] > width || screen[head + 1] > height)) particle.dying = true;
      // Segment k joins point k and k+1; its distance from the head picks
      // the opacity step, so the tail fades towards its end.
      for (let k = 0; k < points - 1; k += 1) {
        const a = k * 3, b = a + 3;
        if (!screen[a + 2] || !screen[b + 2]) continue;
        const x0 = screen[a], y0 = screen[a + 1], x1 = screen[b], y1 = screen[b + 1];
        const length = Math.hypot(x1 - x0, y1 - y0);
        if (length < 1e-3) continue;
        const fromHead = points - 2 - k;
        const alpha = TAIL_ALPHA[Math.min(TAIL_ALPHA.length - 1, Math.floor((fromHead * TAIL_ALPHA.length) / span))] * base;
        const nx = (-(y1 - y0) / length) * reach, ny = ((x1 - x0) / length) * reach;
        const [cr, cg, cb] = coloured ? particle.colour ?? WHITE : WHITE;
        const z0 = world ? depths[k] : 0, z1 = world ? depths[k + 1] : 0;
        let o = quads * 4 * VERTEX;
        out[o++] = x0 + nx; out[o++] = y0 + ny; out[o++] = reach; out[o++] = alpha; out[o++] = cr; out[o++] = cg; out[o++] = cb; out[o++] = z0;
        out[o++] = x0 - nx; out[o++] = y0 - ny; out[o++] = -reach; out[o++] = alpha; out[o++] = cr; out[o++] = cg; out[o++] = cb; out[o++] = z0;
        out[o++] = x1 + nx; out[o++] = y1 + ny; out[o++] = reach; out[o++] = alpha; out[o++] = cr; out[o++] = cg; out[o++] = cb; out[o++] = z1;
        out[o++] = x1 - nx; out[o++] = y1 - ny; out[o++] = -reach; out[o++] = alpha; out[o++] = cr; out[o++] = cg; out[o++] = cb; out[o] = z1;
        quads += 1;
      }
    }
    if (!quads) return;

    overlayState(gl, depthTest);
    const program = this.program;
    gl.useProgram(program);
    gl.uniform2f(gl.getUniformLocation(program, "u_viewport"), width, height);
    gl.uniform1f(gl.getUniformLocation(program, "u_half"), half);
    gl.uniform1f(gl.getUniformLocation(program, "u_ratio"), ratio);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, out.subarray(0, quads * 4 * VERTEX), gl.STREAM_DRAW);
    const position = gl.getAttribLocation(program, "a_pos");
    const edge = gl.getAttribLocation(program, "a_edge");
    const colour = gl.getAttribLocation(program, "a_colour");
    const depth = gl.getAttribLocation(program, "a_depth");
    gl.uniform1f(gl.getUniformLocation(program, "u_depth"), depthTest ? 1 : 0);
    gl.enableVertexAttribArray(position);
    gl.enableVertexAttribArray(edge);
    gl.enableVertexAttribArray(colour);
    gl.enableVertexAttribArray(depth);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, VERTEX * 4, 0);
    gl.vertexAttribPointer(edge, 2, gl.FLOAT, false, VERTEX * 4, 8);
    gl.vertexAttribPointer(colour, 3, gl.FLOAT, false, VERTEX * 4, 16);
    gl.vertexAttribPointer(depth, 1, gl.FLOAT, false, VERTEX * 4, 28);
    this.index.bind(gl, quads);
    gl.drawElements(gl.TRIANGLES, quads * 6, gl.UNSIGNED_INT, 0);
    gl.disableVertexAttribArray(position);
    gl.disableVertexAttribArray(edge);
    gl.disableVertexAttribArray(colour);
    gl.disableVertexAttribArray(depth);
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
