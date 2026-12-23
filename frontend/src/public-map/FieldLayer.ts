import type { CustomLayerInterface, Map as MapLibreMap } from "maplibre-gl";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { MS_TO_KN } from "./fieldSample";
import { waveAlpha, waveRgb, windAlpha, windRgb } from "./fieldColors";
import { isHidden } from "./mapStyle";
import { linkProgram, overlayState, WEATHER_LAYER, type WaterMaskTexture } from "./overlayGl";
import { t } from "i18next";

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
 */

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

export class FieldLayer implements CustomLayerInterface {
  readonly id = WEATHER_LAYER.field;
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private gl?: WebGL2RenderingContext;
  private program?: WebGLProgram;
  private buffer?: WebGLBuffer;
  private readonly textures = new Map<string, WebGLTexture>();
  private dark = false;
  private tiles: DecodedFieldTile[] = [];
  private kind: FieldKind = "wind";
  private masked = false;

  constructor(private readonly map: MapLibreMap, private readonly mask: WaterMaskTexture) {}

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
    this.program = linkProgram(gl, `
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
    const buffer = gl.createBuffer();
    if (!buffer) throw new Error(t("map.webglResources"));
    this.buffer = buffer;
  }

  private texture(tile: DecodedFieldTile, kind: FieldKind, masked: boolean): WebGLTexture {
    const key = `${tile.key}/${kind}/${this.dark ? "d" : "l"}${masked ? "/m" : ""}`;
    const existing = this.textures.get(key);
    if (existing) { this.textures.delete(key); this.textures.set(key, existing); return existing; }
    const gl = this.gl!;
    const texture = gl.createTexture();
    if (!texture) throw new Error(t("map.fieldTexture"));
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
    // Masked (waves): grow the sea a few cells inland so there is colour right
    // up to the real coastline; the mask removes whatever lands on land.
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
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    this.textures.set(key, texture);
    while (this.textures.size > 320) {
      const oldest = this.textures.keys().next().value as string | undefined;
      if (!oldest) break;
      const removed = this.textures.get(oldest);
      if (removed) gl.deleteTexture(removed);
      this.textures.delete(oldest);
    }
    return texture;
  }

  render(gl: WebGL2RenderingContext) {
    const program = this.program, tiles = this.tiles, kind = this.kind;
    if (!program || !this.buffer || !tiles.length) return;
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
    // Tilted over the terrain (N05) the flat rectangle would warp too; the
    // mesh follows the perspective and the ground.
    const cells = globe || this.map.getPitch() > 1 ? 8 : 1;
    for (const tile of tiles) {
      const n = 2 ** tile.header.z;
      const overlap = tile.header.overlap ?? 0;
      const u0 = overlap / tile.header.width, u1 = (tile.header.width - overlap) / tile.header.width;
      const v0 = overlap / tile.header.height, v1 = (tile.header.height - overlap) / tile.header.height;
      const grid: Array<{ x: number; y: number; u: number; v: number; hidden: boolean }> = [];
      for (let row = 0; row <= cells; row += 1) for (let col = 0; col <= cells; col += 1) {
        const fx = col / cells, fy = row / cells;
        const longitude = ((tile.header.x + fx) / n) * 360 - 180, latitude = latitudeAt(tile.header.y + fy, tile.header.z);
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
      if (!vertices.length) continue;
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STREAM_DRAW);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
      gl.vertexAttribPointer(texcoord, 2, gl.FLOAT, false, 16, 8);
      gl.bindTexture(gl.TEXTURE_2D, this.texture(tile, kind, masked));
      gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 4);
    }
    gl.disableVertexAttribArray(position);
    gl.disableVertexAttribArray(texcoord);
  }

  /** Frees the GPU resources; the map itself frees its context on remove. */
  destroy() {
    const gl = this.gl;
    if (!gl) return;
    for (const texture of this.textures.values()) gl.deleteTexture(texture);
    this.textures.clear();
    if (this.buffer) gl.deleteBuffer(this.buffer);
    if (this.program) gl.deleteProgram(this.program);
    this.gl = undefined;
    this.program = undefined;
    this.buffer = undefined;
  }
}
