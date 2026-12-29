import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import type { FieldSource } from "../weather-map/FieldSource";
import { fromBearing, turnAndScale, type TerrainFlowSource } from "../weather-map/terrainFlow";
import { aroundHouses, emptyHouseFlow, type BuildingField } from "../lib/buildings/buildingFlow";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { isHidden } from "./mapStyle";
import { advectionPxPerSecond, mercatorStretch, metresPerPixel } from "../weather-map/WindAnimationLayer";
import { GlObjects, overlayState, screenOf, WEATHER_LAYER } from "./overlayGl";
import { DENSITY_AT_LEVEL, FramePacer, LoadGovernor } from "./framePacer";
import { windRgb, type RGB } from "./fieldColors";
import { MS_TO_KN } from "./fieldSample";
import { t } from "i18next";
import { TUNING } from "./mapTuning";
import { markOnce, START_MARK } from "./startMarks";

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
 *
 * GPU trails (2026-12-28, "smoother, as if it had more fps"): the trails live
 * on the GPU. Each frame the CPU still moves every streak's HEAD with the
 * same rules as before (model wind, terrain, lee, vortex street, houses) and
 * writes only that one point per streak into a ring of TRAIL_POINTS slots
 * (one texture row block per slot). The vertex shader reads the ring,
 * projects both ends of every tail segment with the frame's matrix and
 * builds the antialiased quad; before, the CPU projected 22 points per streak
 * and sent ~1.4 M floats a frame. Positions are stored as two float32 halves
 * (hi + lo) relative to the view's centre, so they do not jitter close in.
 * A dying streak writes its frozen head again, so its tail drains exactly as
 * before. Frame pacing: framePacer.ts (steady 60, else steady 30).
 * ---------------------------------------------------------------------- */

const AREA_PER_PARTICLE = TUNING.particleAreaPx.value;
const MAX_PARTICLES = TUNING.maxParticles.value;
/** Coloured streaks: denser, thinner, fainter (the user's draft values, 2026-12-28). */
const COLOURED = TUNING.colouredStreaks.value;
const MIN_PARTICLES = TUNING.minParticles.value;
const MAX_AGE_S = 5;
/** Positions kept per particle = tail length in frames. */
const TRAIL_POINTS = TUNING.trailPoints.value;
/** Tail opacity steps, head first (one stroke call per step). */
const TAIL_ALPHA = [0.85, 0.6, 0.4, 0.24, 0.12];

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
const { waverDeg: LEE_WAVER_DEG, speedVariation: LEE_SPEED_VARIATION, shorterLife: LEE_SHORTER_LIFE } = TUNING.lee.value;
/** Vortex street over the sea: sway (degrees), wavelength along the wind and across (metres), drift speed (m/s). */
const STREET_SWAY_DEG = 34;
const STREET_WAVELENGTH_M = 1400;
const STREET_ACROSS_M = 900;
const STREET_DRIFT = 0.6;
const EARTH_M = 40_075_016.686;
/** A new streak tries this often not to start inside a house. */
const SEED_TRIES = 4;

interface Particle {
  /** Its head: world mode [mercX, mercY, metres], screen mode [x, y, 0]. */
  hx: number; hy: number; hz: number;
  /** Its head before this frame's step: the tail points between are filled in straight. */
  px: number; py: number; pz: number;
  /** Distinct points in its tail (1 … TRAIL_POINTS). */
  points: number;
  /** Seeded since its head was last written: its tail starts again. */
  fresh: boolean;
  /** The ring stamp from which its tail counts (older slots belong to its last life). */
  born: number;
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

/** Every streak segment is a quad this much wider than the line, for the edge. */
const EDGE_PX = 1;
/** Ring layout: streak p of slot s sits at texel (p % RING_ROW, s * RING_ROWS + p / RING_ROW). */
const RING_ROW = 1024;
const RING_ROWS = 3;
export const RING_CAPACITY = RING_ROW * RING_ROWS;
/** One tail point per this much time (s): a slower frame moves each head once and fills in the points
 *  between in a straight line, so tails keep their length and the CPU does not work harder when slow. */
const STEP_S = 1 / 60;
const MAX_STEPS = 4;

/** Splits a float64 into float32 hi + lo (hi + lo ≈ value to ~1e-14). */
function split(value: number): [number, number] {
  const hi = Math.fround(value);
  return [hi, value - hi];
}

const VERTEX_SHADER = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D u_pos; uniform highp sampler2D u_z; uniform highp sampler2D u_part;
uniform mat4 u_matrix; uniform vec2 u_oHi; uniform vec2 u_oLo; uniform float u_worldSize; uniform bool u_world;
uniform vec2 u_viewport; uniform float u_reach; uniform float u_base; uniform float u_tail[${TAIL_ALPHA.length}];
uniform float u_stamp[${TRAIL_POINTS}]; uniform int u_slot; uniform float u_depth;
out vec2 v_edge; out vec3 v_colour;
const int T = ${TRAIL_POINTS}; const int ROW = ${RING_ROW}; const int ROWS = ${RING_ROWS}; const int STEPS = ${TAIL_ALPHA.length};
ivec2 texel(int p, int slot) { return ivec2(p % ROW, slot * ROWS + p / ROW); }
bool place(int p, int slot, out vec2 px, out float depth) {
  vec4 a = texelFetch(u_pos, texel(p, slot), 0);
  depth = 0.0;
  if (!u_world) { px = a.xy + a.zw; return true; }
  vec2 rel = (a.xy - u_oHi) + (a.zw - u_oLo);
  float z = texelFetch(u_z, texel(p, slot), 0).r;
  vec4 c = u_matrix * vec4(rel * u_worldSize, z, 1.0);
  if (!(c.w > 1e-9)) return false;
  vec3 ndc = c.xyz / c.w;
  px = vec2((ndc.x + 1.0) * 0.5 * u_viewport.x, (1.0 - ndc.y) * 0.5 * u_viewport.y);
  depth = ndc.z;
  return true;
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  v_edge = vec2(0.0); v_colour = vec3(0.0);
  int p = gl_InstanceID / (T - 1);
  int k = gl_InstanceID - p * (T - 1);
  int fresh = (u_slot - k + 2 * T) % T, older = (u_slot - k - 1 + 2 * T) % T;
  vec4 part = texelFetch(u_part, ivec2(p % ROW, p / ROW), 0);
  if (u_stamp[older] < part.x || u_stamp[fresh] < part.x) return;
  vec2 a, b; float za, zb;
  if (!place(p, older, a, za) || !place(p, fresh, b, zb)) return;
  vec2 d = b - a; float len = length(d);
  if (len < 1e-3) return;
  vec2 n = vec2(-d.y, d.x) / len * u_reach;
  int corner = gl_VertexID;
  float side = (corner == 0 || corner == 2) ? 1.0 : -1.0;
  vec2 at = corner < 2 ? a : b;
  float z = corner < 2 ? za : zb;
  vec2 px = at + n * side;
  vec2 c = px / u_viewport * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, u_depth > 0.5 ? clamp(z, -1.0, 1.0) : 0.0, 1.0);
  v_edge = vec2(side * u_reach, u_tail[min(STEPS - 1, (k * STEPS) / (T - 1))] * u_base);
  v_colour = part.yzw;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float; uniform float u_half; uniform float u_ratio; in vec2 v_edge; in vec3 v_colour; out vec4 colour;
void main() { float cover = clamp(0.5 - (abs(v_edge.x) - u_half) * u_ratio, 0.0, 1.0) * v_edge.y; colour = vec4(v_colour * cover, cover); }`;

export class ParticleLayer implements CustomLayerInterface {
  readonly id = WEATHER_LAYER.particles;
  readonly type = "custom" as const;
  /** "3d": MapLibre keeps its depth (terrain, houses) for us; render() tests against it only when tilted. */
  readonly renderingMode = "3d" as const;
  private gl?: WebGL2RenderingContext;
  /** Every GL object of this layer (option 46). */
  readonly objects = new GlObjects();
  private program?: WebGLProgram;
  private vao?: WebGLVertexArrayObject;
  private posTexture?: WebGLTexture;
  private zTexture?: WebGLTexture;
  private partTexture?: WebGLTexture;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  /** One slot's heads (hi xy, lo xy), heights, and every streak's (born, colour). */
  private readonly slotPos = new Float32Array(RING_CAPACITY * 4);
  private readonly slotZ = new Float32Array(RING_CAPACITY);
  private readonly part = new Float32Array(RING_CAPACITY * 4);
  /** Stamp of every ring slot (-1: never written), the current slot and the stamp counter. */
  private readonly stamps = new Float32Array(TRAIL_POINTS).fill(-1);
  private slot = 0;
  private stamp = 0;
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
  private running = false;
  private last = 0;
  private dark = false;
  private coloured = true;
  private width = 0;
  private height = 0;
  // Screen trails belong to the old camera; ground trails stay where they are.
  private readonly onMove = () => { if (!this.world) this.reseed(); };
  private readonly pacer = new FramePacer();
  private readonly governor = new LoadGovernor();
  private onLoad: ((level: number) => void) | null = null;
  /** Running asked for, and the canvas on screen (option 11). */
  private wanted = false;
  private onScreen = true;
  private frameStart = 0;
  private drew = false;
  private raf = 0;
  private lastDrawn = 0;
  /** A frame with streaks is on screen: the next one comes `pacer.wait` frames later.
   *  MapLibre draws a repaint on its next animation frame, so waiting one
   *  frame means asking for the repaint one animation frame from now. */
  private readonly onRendered = () => {
    if (!this.drew) return;
    this.drew = false;
    markOnce(START_MARK.weather);
    const now = performance.now();
    if (this.lastDrawn) this.pacer.noteFrameGap((now - this.lastDrawn) / (this.pacer.wait + 1));
    this.lastDrawn = now;
    this.pacer.drawn(now, this.frameStart ? now - this.frameStart : 0);
    this.frameStart = 0;
    if (this.governor.update(now, this.pacer.divisor > this.pacer.base)) this.onLoad?.(this.governor.level);
    if (!this.running || this.raf) return;
    let wait = this.pacer.wait;
    if (!wait) { this.map.triggerRepaint(); return; }
    const tick = () => {
      wait -= 1;
      if (wait > 0) { this.raf = requestAnimationFrame(tick); return; }
      this.raf = 0;
      if (this.running) this.map.triggerRepaint();
    };
    this.raf = requestAnimationFrame(tick);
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
    this.wanted = running;
    this.apply();
  }

  /** The canvas is out of sight (option 11): no streak frames at all. */
  setOnScreen(onScreen: boolean) {
    this.onScreen = onScreen;
    this.apply();
  }

  /** No input for a minute (option 11): the streaks run at half the rate. */
  setIdle(idle: boolean) { this.pacer.setIdle(idle); }

  /** Told when the load governor changes level (option 10). */
  setLoadListener(listener: ((level: number) => void) | null) { this.onLoad = listener; }

  /** The governor's level now: 0 full … 3 (framePacer.ts). */
  get loadLevel() { return this.governor.level; }

  private apply() {
    const running = this.wanted && this.onScreen;
    if (running === this.running) return;
    this.running = running;
    this.last = 0;
    this.lastDrawn = 0;
    this.pacer.reset();
    this.map.triggerRepaint();
  }

  onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext) {
    if (this.gl === gl && this.program) return;
    this.gl = gl;
    this.objects.attach(gl);
    this.program = this.objects.program(VERTEX_SHADER, FRAGMENT_SHADER);
    this.uniforms.clear();
    const vao = this.objects.vertexArray();
    const texture = (internal: number, format: number, height: number) => {
      const made = this.objects.texture();
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, RING_ROW, height, 0, format, gl.FLOAT, null);
      return made;
    };
    if (!vao) throw new Error(t("map.noAnimation"));
    this.vao = vao;
    this.posTexture = texture(gl.RGBA32F, gl.RGBA, RING_ROWS * TRAIL_POINTS);
    this.zTexture = texture(gl.R32F, gl.RED, RING_ROWS * TRAIL_POINTS);
    this.partTexture = texture(gl.RGBA32F, gl.RGBA, RING_ROWS);
    gl.bindTexture(gl.TEXTURE_2D, null);
    // A new context has no ring: every streak starts again.
    this.stamps.fill(-1);
    this.reseed();
  }

  private uniform(name: string) {
    if (!this.uniforms.has(name)) this.uniforms.set(name, this.gl!.getUniformLocation(this.program!, name));
    return this.uniforms.get(name) ?? null;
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
      particle.hx = (at.lng + 180) / 360; particle.hy = mercatorY(at.lat); particle.hz = this.elevation(at.lng, at.lat);
    } else {
      particle.hx = sx; particle.hy = sy; particle.hz = 0;
    }
    particle.px = particle.hx; particle.py = particle.hy; particle.pz = particle.hz;
    particle.points = 1;
    particle.fresh = true;
    particle.age = spreadAge ? Math.random() * MAX_AGE_S * 0.8 : 0;
    particle.dying = false;
    particle.phase = Math.random() * Math.PI * 2;
    particle.zoom = this.map.getZoom();
    particle.rank = Math.random();
    particle.turn = Number.NaN;
    particle.speed = 1;
  }

  /** Moves every head by `dt` (s) with the model wind and the terrain's and houses' rules; `points` tail points pass. */
  private step(source: FieldSource, dt: number, points: number, now: number, zoom: number, width: number, height: number, world: boolean) {
    const centreLatitude = this.map.getCenter().lat;
    const pxPerMs = advectionPxPerSecond(metresPerPixel(zoom, centreLatitude));
    // One screen pixel (flat, at the camera's zoom) in mercator units.
    const perPixel = 1 / (512 * 2 ** zoom);
    this.travelled += pxPerMs * perPixel * dt;
    const ease = 1 - Math.exp(-dt / TERRAIN_EASE_S);
    const sink = 1 - Math.exp(-dt / SINK_EASE_S);
    const terrain = this.terrain;
    const coloured = this.coloured;
    for (const particle of this.particles) {
      particle.px = particle.hx; particle.py = particle.hy; particle.pz = particle.hz;
      if (particle.fresh) continue;
      // Zoomed out past where it started: thinned out by chance, as many as the view grew.
      if (!particle.dying && particle.zoom - zoom > THIN_FROM && particle.rank > 4 ** (zoom - particle.zoom)) particle.dying = true;
      if (particle.dying) {
        // The head stays; writing it again drains the tail point by point.
        particle.points -= points;
        if (particle.points < 2) this.seed(particle, width, height);
        continue;
      }
      particle.age += dt;
      const hx = particle.hx, hy = particle.hy;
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
        const ground = this.elevation(nx * 360 - 180, latitudeOf(ny)), was = particle.hz;
        particle.hx = nx; particle.hy = ny;
        particle.hz = ground >= was || !Number.isFinite(was) ? ground : was + (ground - was) * sink;
      } else {
        particle.hx = hx + u * step; particle.hy = hy - v * step;
      }
      particle.points = Math.min(TRAIL_POINTS, particle.points + points);
      if (particle.age > MAX_AGE_S * (1 - LEE_SHORTER_LIFE * turbulence)) particle.dying = true;
    }
  }

  /** Writes every head into the next ring slot, `share` (0–1] of the way from its last head. */
  private writeSlot(gl: WebGL2RenderingContext, rows: number, share: number) {
    this.slot = (this.slot + 1) % TRAIL_POINTS;
    this.stamp += 1;
    this.stamps[this.slot] = this.stamp;
    const pos = this.slotPos, z = this.slotZ;
    this.particles.forEach((particle, p) => {
      if (particle.fresh) { particle.fresh = false; particle.born = this.stamp; }
      const between = (from: number, to: number) => (share >= 1 ? to : from + (to - from) * share);
      const [xh, xl] = split(between(particle.px, particle.hx)), [yh, yl] = split(between(particle.py, particle.hy));
      pos[p * 4] = xh; pos[p * 4 + 1] = yh; pos[p * 4 + 2] = xl; pos[p * 4 + 3] = yl;
      z[p] = between(particle.pz, particle.hz);
    });
    gl.bindTexture(gl.TEXTURE_2D, this.posTexture!);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.slot * RING_ROWS, RING_ROW, rows, gl.RGBA, gl.FLOAT, pos.subarray(0, rows * RING_ROW * 4));
    gl.bindTexture(gl.TEXTURE_2D, this.zTexture!);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, this.slot * RING_ROWS, RING_ROW, rows, gl.RED, gl.FLOAT, z.subarray(0, rows * RING_ROW));
  }

  render(gl: WebGL2RenderingContext, options?: CustomRenderMethodInput) {
    const source = this.source;
    if (!this.running || !source || !this.tiles.length || !this.program || !this.vao) { this.last = 0; this.lastDrawn = 0; this.pacer.reset(); return; }
    // The next frame is asked for once this one is on screen (onRendered).
    this.drew = true;
    const now = performance.now();
    const elapsed = this.last ? Math.min(MAX_STEPS * STEP_S, (now - this.last) / 1000) : STEP_S;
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
    const density = (coloured ? COLOURED.density : 1) * DENSITY_AT_LEVEL[this.governor.level];
    const target = Math.min(RING_CAPACITY, Math.max(MIN_PARTICLES, Math.min(MAX_PARTICLES * density, Math.floor((width * height * density) / AREA_PER_PARTICLE))));
    while (this.particles.length < target) {
      const particle: Particle = { hx: 0, hy: 0, hz: 0, px: 0, py: 0, pz: 0, points: 1, fresh: true, born: 0, age: 0, dying: false, phase: 0, zoom, rank: 0, turn: Number.NaN, speed: 1 };
      this.seed(particle, width, height, true);
      this.particles.push(particle);
    }
    if (this.particles.length > target) this.particles.length = target;
    const count = this.particles.length;
    const rows = Math.ceil(count / RING_ROW);

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    // One step per frame; a slow frame fills in the tail points it skipped, so tails keep their length.
    const steps = Math.max(1, Math.min(MAX_STEPS, Math.round(elapsed / STEP_S)));
    this.step(source, elapsed, steps, now, zoom, width, height, world);
    for (let k = 1; k <= steps; k += 1) this.writeSlot(gl, rows, k / steps);

    // Every streak: its born stamp and colour; a head off screen ends it.
    const centre = this.map.getCenter();
    const worldSize = 512 * 2 ** zoom;
    const ox = ((centre.lng + 180) / 360) * worldSize, oy = mercatorY(centre.lat) * worldSize;
    const part = this.part;
    this.particles.forEach((particle, p) => {
      const [cr, cg, cb] = coloured ? particle.colour ?? WHITE : WHITE;
      part[p * 4] = particle.born; part[p * 4 + 1] = cr; part[p * 4 + 2] = cg; part[p * 4 + 3] = cb;
      if (particle.dying) return;
      let sx: number, sy: number, visible = true;
      if (world) {
        const m = matrix!;
        const wx = particle.hx * worldSize, wy = particle.hy * worldSize, wz = particle.hz;
        const w = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        visible = w > 1e-9;
        sx = ((m[0] * wx + m[4] * wy + m[8] * wz + m[12]) / w + 1) * 0.5 * width;
        sy = (1 - (m[1] * wx + m[5] * wy + m[9] * wz + m[13]) / w) * 0.5 * height;
      } else { sx = particle.hx; sy = particle.hy; }
      if (!visible || sx < 0 || sy < 0 || sx > width || sy > height) particle.dying = true;
    });
    gl.bindTexture(gl.TEXTURE_2D, this.partTexture!);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, RING_ROW, rows, gl.RGBA, gl.FLOAT, part.subarray(0, rows * RING_ROW * 4));

    const depthTest = world && Boolean(this.map.getTerrain());
    const base = coloured ? COLOURED.opacity : this.dark ? 0.8 : 0.92;
    const half = (coloured ? COLOURED.widthPx : this.dark ? 1.05 : 1.2) / 2;
    overlayState(gl, depthTest);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    const units: [string, WebGLTexture][] = [["u_pos", this.posTexture!], ["u_z", this.zTexture!], ["u_part", this.partTexture!]];
    units.forEach(([name, tex], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(this.uniform(name), unit);
    });
    if (world) {
      // The frame's matrix moved to the view's centre (float64 here), so the shader works in small numbers.
      const m = matrix!;
      const rtc = new Float32Array(16);
      for (let i = 0; i < 12; i += 1) rtc[i] = m[i];
      rtc[12] = m[0] * ox + m[4] * oy + m[12];
      rtc[13] = m[1] * ox + m[5] * oy + m[13];
      rtc[14] = m[2] * ox + m[6] * oy + m[14];
      rtc[15] = m[3] * ox + m[7] * oy + m[15];
      gl.uniformMatrix4fv(this.uniform("u_matrix"), false, rtc);
      const [xh, xl] = split(ox / worldSize), [yh, yl] = split(oy / worldSize);
      gl.uniform2f(this.uniform("u_oHi"), xh, yh);
      gl.uniform2f(this.uniform("u_oLo"), xl, yl);
    }
    gl.uniform1f(this.uniform("u_worldSize"), worldSize);
    gl.uniform1i(this.uniform("u_world"), world ? 1 : 0);
    gl.uniform2f(this.uniform("u_viewport"), width, height);
    gl.uniform1f(this.uniform("u_reach"), half + EDGE_PX);
    gl.uniform1f(this.uniform("u_base"), base);
    gl.uniform1fv(this.uniform("u_tail"), TAIL_ALPHA);
    gl.uniform1fv(this.uniform("u_stamp"), this.stamps);
    gl.uniform1i(this.uniform("u_slot"), this.slot);
    gl.uniform1f(this.uniform("u_depth"), depthTest ? 1 : 0);
    gl.uniform1f(this.uniform("u_half"), half);
    gl.uniform1f(this.uniform("u_ratio"), ratio);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count * (TRAIL_POINTS - 1));
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** The WebGL context was lost (option 1, 2026-12-28): its objects died with
   *  it. Forget them without deleting, so the next onAdd builds them anew. */
  contextLost() { this.release(false); }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.map.off("move", this.onMove);
    this.map.off("render", this.onRendered);
    this.release(true);
  }

  private release(free: boolean) {
    this.objects.release(free);
    this.gl = undefined;
    this.program = undefined;
    this.vao = undefined;
    this.posTexture = this.zTexture = this.partTexture = undefined;
    this.uniforms.clear();
  }
}
