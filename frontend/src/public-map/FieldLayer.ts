import type { CustomLayerInterface, Map as MapLibreMap } from "maplibre-gl";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { bearingOf, MS_TO_KN, sampleTiles, waveReading, type WaveComponent } from "./fieldSample";
import { TERRAIN_ZOOM, tileXY, type TerrainFlowSource } from "../weather-map/terrainFlow";
import { waveAlpha, waveRgb, windAlpha, windRgb } from "./fieldColors";
import { isHidden } from "./mapStyle";
import { GlObjects, overlayState, WEATHER_LAYER } from "./overlayGl";
import type { WaterMask } from "./waterMask";

/**
 * The public map's colour field (2026-11-20). Same WebGL approach as
 * weather-map/WindFieldLayer.ts — one premultiplied texture per tile, the
 * published overlap ring kept for the filter, one-cell holes repaired, a soft
 * fade at the edge of the model's domain — but painted with the map's own
 * continuous wind ramp and the intensity-weighted wave ramp, per theme.
 * The shared layer stays untouched for the embedded results map.
 *
 * Waves reach the coast exactly (2026-11-20, "die Färbung soll direkt an die
 * Küste dran gehen, jetzt ist das so gepixelt"): the model's sea cells are
 * grown a few cells inland, and the result is cut with a WATER MASK rendered
 * from the vector tiles — so the edge follows the real coastline instead of
 * the model's coarse land/sea staircase.
 *
 * Since stage 2 (2026-12-05) a MapLibre custom layer in the ground map, under
 * the place names; before its own canvas and WebGL context over the map.
 *
 * Sheltered water (2026-12-26, docs/terrain-flow.md): close in (terrain
 * response active), the wave colour is painted per terrain tile (~400 m
 * cells) as height × exposure — a closed bay towards the incoming sea gets
 * the lower colour. Built a few tiles per frame; until every tile in view is
 * ready the plain field is drawn, so nothing is ever half-painted or doubled.
 */

/** Cells per side of a sheltered-wave texture (one terrain tile, zoom 9). */
const EXPOSED_SIZE = 128;
/** CPU time per frame for building sheltered-wave textures: 4 ms of a 16.7 ms frame (2026-12-28, was 10 ms,
 *  which left a 60 fps frame too little for the rest; the plain field shows until all are built). */
const EXPOSED_BUDGET_MS = 4;
/** More terrain tiles in view than this (a tilted view to the horizon): plain field. */
const EXPOSED_MAX_TILES = 48;

export type FieldKind = "wind" | "waves";

function latitudeAt(y: number, zoom: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** zoom))) * 180) / Math.PI;
}

const EDGE_FADE_RADIUS = 2;
const EDGE_FADE_MIN = 0.22;

function valueAt(kind: FieldKind, arrays: Record<string, Float32Array>, index: number): number | undefined {
  if (kind === "wind") {
    const u = arrays.wind_u?.[index], v = arrays.wind_v?.[index];
    return u === undefined || v === undefined ? undefined : Math.hypot(u, v) * MS_TO_KN;
  }
  return arrays.total_wave_height?.[index];
}

function upload(gl: WebGL2RenderingContext, texture: WebGLTexture, width: number, height: number, pixels: Uint8Array) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
}

/** Bilinear read of a grown value grid at a point, weighting only finite cells. */
function sampleGrown(tile: DecodedFieldTile, values: Float32Array, longitude: number, latitude: number): number | undefined {
  const z = tile.header.z;
  const worldX = ((longitude + 180) / 360) * 2 ** z;
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, latitude));
  const worldY = ((1 - Math.asinh(Math.tan((clamped * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z;
  if (Math.floor(worldX) !== tile.header.x || Math.floor(worldY) !== tile.header.y) return undefined;
  const overlap = tile.header.overlap ?? 0;
  const w = tile.header.width, h = tile.header.height, inner = w - overlap * 2;
  const px = Math.max(0, Math.min(w - 1.001, overlap + (worldX - tile.header.x) * inner - 0.5));
  const py = Math.max(0, Math.min(h - 1.001, overlap + (worldY - tile.header.y) * inner - 0.5));
  const x0 = Math.floor(px), y0 = Math.floor(py), dx = px - x0, dy = py - y0;
  let sum = 0, weight = 0;
  const add = (x: number, y: number, wgt: number) => {
    const v = values[y * w + x];
    if (Number.isFinite(v)) { sum += v * (wgt + 1e-3); weight += wgt + 1e-3; }
  };
  add(x0, y0, (1 - dx) * (1 - dy)); add(x0 + 1, y0, dx * (1 - dy)); add(x0, y0 + 1, (1 - dx) * dy); add(x0 + 1, y0 + 1, dx * dy);
  return weight > 0 ? sum / weight : undefined;
}

export class FieldLayer implements CustomLayerInterface {
  readonly id = WEATHER_LAYER.field;
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private gl?: WebGL2RenderingContext;
  /** Every GL object of this layer (option 46). */
  readonly objects = new GlObjects();
  private program?: WebGLProgram;
  private buffer?: WebGLBuffer;
  private readonly textures = new Map<string, WebGLTexture>();
  private dark = false;
  private tiles: DecodedFieldTile[] = [];
  private kind: FieldKind = "wind";
  private masked = false;
  private terrain: TerrainFlowSource | null = null;
  private component: WaveComponent = "total";
  /** Grown values per field tile (see `grown`), shared by both paint paths. */
  private readonly grownCache = new Map<string, Float32Array>();
  /** Sheltered-wave textures per terrain tile: the newest and its key. */
  private readonly exposed = new Map<string, { key: string; texture: WebGLTexture }>();
  private terrainVersion = 0;
  private versionTimer = 0;

  /** Side of a sheltered tile's picture: halved under load (option 10). */
  private exposedSize = EXPOSED_SIZE;

  constructor(private readonly map: MapLibreMap, private readonly mask: WaterMask) {}

  /** Under load (option 10) the sheltered tiles are built at half the
   *  resolution; the values themselves stay. */
  setCoarse(coarse: boolean) {
    const size = coarse ? EXPOSED_SIZE / 2 : EXPOSED_SIZE;
    if (size === this.exposedSize) return;
    this.exposedSize = size;
    this.map.triggerRepaint();
  }

  /** Terrain response for sheltered water, or null for the plain field. */
  setTerrain(terrain: TerrainFlowSource | null) { this.terrain = terrain; }

  /** Which wave part the field shows: its own direction decides the exposure. */
  setWaveComponent(component: WaveComponent) { this.component = component; }

  /** A terrain tile arrived: rebuild the sheltered textures, at most a few times a second. */
  terrainChanged() {
    if (this.versionTimer) return;
    this.versionTimer = window.setTimeout(() => {
      this.versionTimer = 0;
      this.terrainVersion += 1;
      this.map.triggerRepaint();
    }, 250);
  }

  setDark(dark: boolean) { this.dark = dark; }

  /** What to paint; `masked` cuts the colour at the real coastline (waves). */
  setData(tiles: DecodedFieldTile[], kind: FieldKind, masked: boolean) {
    this.tiles = tiles;
    this.kind = kind;
    this.masked = masked;
    this.map.triggerRepaint();
  }

  onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext) {
    // Added again after every style swap: the context stays, so do the
    // program and the tile textures.
    if (this.gl === gl && this.program) return;
    this.gl = gl;
    this.objects.attach(gl);
    this.program = this.objects.program(`
      attribute vec2 a_position; attribute vec2 a_texcoord; varying vec2 v_texcoord;
      void main(){ gl_Position=vec4(a_position,0.0,1.0); v_texcoord=a_texcoord; }
    `, `
      precision mediump float; varying vec2 v_texcoord;
      uniform sampler2D u_texture; uniform sampler2D u_mask; uniform float u_useMask; uniform vec2 u_viewport;
      void main(){
        vec4 colour = texture2D(u_texture, v_texcoord);
        float sea = u_useMask > 0.5 ? texture2D(u_mask, vec2(gl_FragCoord.x / u_viewport.x, 1.0 - gl_FragCoord.y / u_viewport.y)).r : 1.0;
        gl_FragColor = colour * sea;
      }
    `);
    this.buffer = this.objects.buffer();
  }

  /** The tile's values with one-cell holes repaired and — masked — the sea
   *  grown a few cells inland, so there is colour right up to the real coast. */
  private grown(tile: DecodedFieldTile, kind: FieldKind, masked: boolean): Float32Array {
    const key = `${tile.key}/${kind}${masked ? "/m" : ""}`;
    const cached = this.grownCache.get(key);
    if (cached) return cached;
    const { width, height } = tile.header;
    const published = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return undefined;
      const value = valueAt(kind, tile.arrays, y * width + x);
      return value !== undefined && Number.isFinite(value) ? value : undefined;
    };
    let values = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const own = published(x, y);
      if (own !== undefined) { values[y * width + x] = own; continue; }
      const w = published(x - 1, y), e = published(x + 1, y), n = published(x, y - 1), s = published(x, y + 1);
      values[y * width + x] = w !== undefined && e !== undefined ? (w + e) / 2 : n !== undefined && s !== undefined ? (n + s) / 2 : Number.NaN;
    }
    if (masked) {
      for (let pass = 0; pass < 4; pass += 1) {
        const next = values.slice();
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          if (Number.isFinite(values[y * width + x])) continue;
          let sum = 0, count = 0;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const v = values[ny * width + nx];
            if (Number.isFinite(v)) { sum += v; count += 1; }
          }
          if (count) next[y * width + x] = sum / count;
        }
        values = next;
      }
    }
    this.grownCache.set(key, values);
    while (this.grownCache.size > 96) {
      const oldest = this.grownCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.grownCache.delete(oldest);
    }
    return values;
  }

  private texture(tile: DecodedFieldTile, kind: FieldKind, masked: boolean): WebGLTexture {
    const key = `${tile.key}/${kind}/${this.dark ? "d" : "l"}${masked ? "/m" : ""}`;
    const existing = this.textures.get(key);
    if (existing) { this.textures.delete(key); this.textures.set(key, existing); return existing; }
    const gl = this.gl!;
    const texture = this.objects.texture();
    const { width, height } = tile.header;
    const values = this.grown(tile, kind, masked);
    const has = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? true : Number.isFinite(values[y * width + x]));
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const value = values[y * width + x];
      if (!Number.isFinite(value)) continue;
      let covered = 0, weight = 0;
      if (masked) { covered = 1; weight = 1; } else for (let dy = -EDGE_FADE_RADIUS; dy <= EDGE_FADE_RADIUS; dy += 1) for (let dx = -EDGE_FADE_RADIUS; dx <= EDGE_FADE_RADIUS; dx += 1) {
        const wgt = 1 / (1 + Math.hypot(dx, dy));
        weight += wgt;
        if (has(x + dx, y + dy)) covered += wgt;
      }
      const color = kind === "wind" ? windRgb(value) : waveRgb(value);
      const alpha = Math.round((kind === "wind" ? windAlpha(value, this.dark) : waveAlpha(value, this.dark)) * Math.max(EDGE_FADE_MIN, covered / weight));
      const scale = alpha / 255, target = (y * width + x) * 4;
      pixels[target] = Math.round(color[0] * scale);
      pixels[target + 1] = Math.round(color[1] * scale);
      pixels[target + 2] = Math.round(color[2] * scale);
      pixels[target + 3] = alpha;
    }
    upload(gl, texture, width, height, pixels);
    this.textures.set(key, texture);
    while (this.textures.size > 320) {
      const oldest = this.textures.keys().next().value as string | undefined;
      if (!oldest) break;
      const removed = this.textures.get(oldest);
      this.objects.free(removed);
      this.textures.delete(oldest);
    }
    return texture;
  }

  /** Terrain tiles in view, or null when the sheltered path does not apply. */
  private exposedTiles(): Array<{ x: number; y: number }> | null {
    const terrain = this.terrain;
    if (this.kind !== "waves" || !terrain?.isActive || this.map.getProjection()?.type === "globe") return null;
    const bounds = this.map.getBounds();
    const nw = tileXY(bounds.getWest(), bounds.getNorth()), se = tileXY(bounds.getEast(), bounds.getSouth());
    const count = (se.x - nw.x + 1) * (se.y - nw.y + 1);
    if (count > EXPOSED_MAX_TILES || count <= 0) return null;
    const list: Array<{ x: number; y: number }> = [];
    for (let y = nw.y; y <= se.y; y += 1) for (let x = nw.x; x <= se.x; x += 1) list.push({ x, y });
    return list;
  }

  /** The wave direction ("from") over a terrain tile: the field's, at its middle or a quarter point. */
  private seaFrom(x: number, y: number): number | undefined {
    const n = 2 ** TERRAIN_ZOOM;
    for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const longitude = ((x + fx) / n) * 360 - 180, latitude = latitudeAt(y + fy, TERRAIN_ZOOM);
      const reading = waveReading(sampleTiles(this.tiles, longitude, latitude, true), this.component);
      if (reading) return (bearingOf(reading.dx, reading.dy) + 180) % 360;
    }
    return undefined;
  }

  /** Height × exposure for one terrain tile, as premultiplied colour. */
  private buildExposed(x: number, y: number, from: number | undefined): Uint8Array {
    const terrain = this.terrain!;
    const n = 2 ** TERRAIN_ZOOM;
    const size = this.exposedSize;
    const pixels = new Uint8Array(size * size * 4);
    const grownTiles = this.tiles.map((tile) => ({ tile, values: this.grown(tile, "waves", true) }));
    let last = grownTiles[0];
    for (let j = 0; j < size; j += 1) {
      const latitude = latitudeAt(y + (j + 0.5) / size, TERRAIN_ZOOM);
      for (let i = 0; i < size; i += 1) {
        const longitude = ((x + (i + 0.5) / size) / n) * 360 - 180;
        let value = last ? sampleGrown(last.tile, last.values, longitude, latitude) : undefined;
        if (value === undefined) {
          for (const entry of grownTiles) {
            value = sampleGrown(entry.tile, entry.values, longitude, latitude);
            if (value !== undefined) { last = entry; break; }
          }
        }
        if (value === undefined) continue;
        const height = from === undefined ? value : value * terrain.waves(longitude, latitude, from);
        const color = waveRgb(height);
        const alpha = Math.round(waveAlpha(height, this.dark));
        const scale = alpha / 255, target = (j * size + i) * 4;
        pixels[target] = Math.round(color[0] * scale);
        pixels[target + 1] = Math.round(color[1] * scale);
        pixels[target + 2] = Math.round(color[2] * scale);
        pixels[target + 3] = alpha;
      }
    }
    return pixels;
  }

  /** Ready textures for every terrain tile in view, building what the frame's budget allows; null = not all ready. */
  private exposedTextures(gl: WebGL2RenderingContext, list: Array<{ x: number; y: number }>): Array<{ x: number; y: number; texture: WebGLTexture }> | null {
    const fieldKey = this.tiles.map((tile) => tile.key).join(",");
    const started = performance.now();
    const ready: Array<{ x: number; y: number; texture: WebGLTexture }> = [];
    let complete = true, pending = false;
    for (const { x, y } of list) {
      const cell = `${x}/${y}`;
      const from = this.seaFrom(x, y);
      const key = `${fieldKey}|${this.component}|${this.dark ? "d" : "l"}|${from === undefined ? "-" : Math.round(from)}|v${this.terrainVersion}|${this.exposedSize}`;
      let entry = this.exposed.get(cell);
      if (!entry || entry.key !== key) {
        if (performance.now() - started < EXPOSED_BUDGET_MS) {
          const texture = entry?.texture ?? this.objects.texture();
          upload(gl, texture, this.exposedSize, this.exposedSize, this.buildExposed(x, y, from));
          entry = { key, texture };
          this.exposed.set(cell, entry);
        } else {
          pending = true;
          // An older picture of the same place is fine meanwhile; none is not.
          if (!entry) complete = false;
        }
      }
      if (entry) ready.push({ x, y, texture: entry.texture });
    }
    if (pending) this.map.triggerRepaint();
    while (this.exposed.size > EXPOSED_MAX_TILES * 2) {
      const oldest = this.exposed.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      const removed = this.exposed.get(oldest);
      this.objects.free(removed?.texture);
      this.exposed.delete(oldest);
    }
    return complete ? ready : null;
  }

  render(gl: WebGL2RenderingContext) {
    const program = this.program, tiles = this.tiles, kind = this.kind;
    if (!program || !this.buffer || !tiles.length) return;
    // Sheltered water first: built now, drawn below with the same mesh code.
    const exposedList = this.exposedTiles();
    const exposed = exposedList && this.masked ? this.exposedTextures(gl, exposedList) : null;
    overlayState(gl);
    gl.useProgram(program);
    const masked = this.masked && this.mask.bind(gl, 1);
    gl.uniform1f(gl.getUniformLocation(program, "u_useMask"), masked ? 1 : 0);
    gl.uniform2f(gl.getUniformLocation(program, "u_viewport"), gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1i(gl.getUniformLocation(program, "u_texture"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "u_mask"), 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const position = gl.getAttribLocation(program, "a_position");
    const texcoord = gl.getAttribLocation(program, "a_texcoord");
    gl.enableVertexAttribArray(position);
    gl.enableVertexAttribArray(texcoord);
    const ratio = this.map.getPixelRatio();
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    // Flat, a tile is one rectangle. On the globe (2026-11-28) it is a small
    // mesh of projected points, so the colour bends with the sphere; cells
    // behind the planet are left out.
    const globe = this.map.getProjection()?.type === "globe";
    // Tilted over the terrain the flat rectangle would warp too; the mesh
    // follows the perspective and the ground.
    const cells = globe || this.map.getPitch() > 1 ? 8 : 1;
    const draw = (z: number, x: number, y: number, uv: [number, number, number, number], texture: WebGLTexture) => {
      const n = 2 ** z;
      const [u0, u1, v0, v1] = uv;
      const grid: Array<{ x: number; y: number; u: number; v: number; hidden: boolean }> = [];
      for (let row = 0; row <= cells; row += 1) for (let col = 0; col <= cells; col += 1) {
        const fx = col / cells, fy = row / cells;
        const longitude = ((x + fx) / n) * 360 - 180, latitude = latitudeAt(y + fy, z);
        const point = this.map.project([longitude, latitude]);
        grid.push({
          x: (point.x * ratio / width) * 2 - 1, y: 1 - (point.y * ratio / height) * 2,
          u: u0 + (u1 - u0) * fx, v: v0 + (v1 - v0) * fy,
          hidden: globe && isHidden(this.map, longitude, latitude),
        });
      }
      const vertices: number[] = [];
      for (let row = 0; row < cells; row += 1) for (let col = 0; col < cells; col += 1) {
        const a = grid[row * (cells + 1) + col], b = grid[row * (cells + 1) + col + 1];
        const c = grid[(row + 1) * (cells + 1) + col], d = grid[(row + 1) * (cells + 1) + col + 1];
        if (a.hidden || b.hidden || c.hidden || d.hidden) continue;
        for (const p of [a, b, c, c, b, d]) vertices.push(p.x, p.y, p.u, p.v);
      }
      if (!vertices.length) return;
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STREAM_DRAW);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
      gl.vertexAttribPointer(texcoord, 2, gl.FLOAT, false, 16, 8);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 4);
    };
    if (exposed && masked) {
      for (const { x, y, texture } of exposed) draw(TERRAIN_ZOOM, x, y, [0, 1, 0, 1], texture);
    } else {
      for (const tile of tiles) {
        const overlap = tile.header.overlap ?? 0;
        const uv: [number, number, number, number] = [
          overlap / tile.header.width, (tile.header.width - overlap) / tile.header.width,
          overlap / tile.header.height, (tile.header.height - overlap) / tile.header.height,
        ];
        draw(tile.header.z, tile.header.x, tile.header.y, uv, this.texture(tile, kind, masked));
      }
    }
    gl.disableVertexAttribArray(position);
    gl.disableVertexAttribArray(texcoord);
  }

  /** Frees the GPU resources; the map itself frees its context on remove. */
  /** The WebGL context was lost (option 1, 2026-12-28): its objects died with
   *  it. Forget them without deleting, so the next onAdd builds them anew. */
  contextLost() { this.release(false); }

  destroy() {
    window.clearTimeout(this.versionTimer);
    this.versionTimer = 0;
    this.release(true);
  }

  private release(free: boolean) {
    this.objects.release(free);
    this.textures.clear();
    this.exposed.clear();
    this.grownCache.clear();
    this.gl = undefined;
    this.program = undefined;
    this.buffer = undefined;
  }
}
