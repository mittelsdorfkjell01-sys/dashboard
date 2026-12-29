import type { CustomLayerInterface, CustomRenderMethodInput, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import { linkProgram } from "./overlayGl";

/**
 * The water mask in the map's own WebGL context (option 2 of the map
 * maturity plan, 2026-12-28; before, a hidden second MapLibre map with its
 * own context, its own tiles and a preserved drawing buffer).
 *
 * A fill layer (`WATER_FILL`, drawn fully clear) makes MapLibre cut the
 * water polygons of the vector tiles into triangles, as it does for every
 * fill. Before each frame (`prerender`) this layer draws those triangles,
 * white on black, into a texture the size of the screen, with MapLibre's
 * own projection per tile (`projectTile`, flat map and globe alike). The
 * wave colour and the wave arrows sample it (`bind`) to stop at the real
 * coast. Only the wave map asks for it (`wanted`).
 *
 * It reads three MapLibre internals: the style's tile manager, a tile's
 * bucket for a layer and the bucket's GPU buffers. Should a MapLibre update
 * move them, `bind` answers false and the wave colour stops at the model's
 * coarse coast, as when the mask failed before; nothing breaks.
 */

/** The clear fill whose triangles are the mask; goes into the style's `between` layers. */
export const WATER_FILL = "swd-water-mask";
const SOURCE = "base";

export function waterFillLayer(): LayerSpecification {
  return { id: WATER_FILL, type: "fill", source: SOURCE, "source-layer": "water", paint: { "fill-color": "rgba(0,0,0,0)", "fill-antialias": false } };
}

/** What `bind` hands to the field and the arrow layer. */
export interface WaterMask {
  bind(gl: WebGL2RenderingContext, unit: number): boolean;
}

interface GpuBuffer { buffer: WebGLBuffer }
interface Segment { vertexOffset: number; primitiveOffset: number; primitiveLength: number }
interface FillBucketLike { layoutVertexBuffer?: GpuBuffer; indexBuffer?: GpuBuffer; segments?: { get(): Segment[] } }
interface TileLike { tileID: { canonical: { z: number; x: number; y: number }; wrap: number }; getBucket(layer: unknown): FillBucketLike | undefined }
interface TileManagerLike { getVisibleCoordinates(): { key: string }[]; getTile(id: unknown): TileLike | undefined }
interface StyleLike { tileManagers?: Record<string, TileManagerLike>; sourceCaches?: Record<string, TileManagerLike>; getLayer(id: string): unknown }

const FRAGMENT = `#version 300 es
precision highp float;
out vec4 colour;
void main() { colour = vec4(1.0); }`;

export class WaterMaskLayer implements CustomLayerInterface, WaterMask {
  readonly id = "swd-water-mask-pass";
  readonly type = "custom" as const;
  readonly renderingMode = "2d" as const;
  private gl: WebGL2RenderingContext | null = null;
  private framebuffer: WebGLFramebuffer | null = null;
  private texture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private size = [0, 0];
  private programs = new Map<string, WebGLProgram>();
  /** A mask was drawn this frame and may be sampled. */
  private ready = false;

  constructor(private readonly map: MapLibreMap, private readonly wanted: () => boolean) {}

  onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext) {
    if (this.gl === gl && this.vao) return;
    this.gl = gl;
    this.vao = gl.createVertexArray();
  }

  /** The mask draws nothing on screen. */
  render() {}

  prerender(gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
    this.ready = false;
    if (!this.wanted()) return;
    try {
      this.ready = this.draw(gl, options);
    } catch {
      this.ready = false;
    }
  }

  bind(gl: WebGL2RenderingContext, unit: number): boolean {
    if (!this.ready || !this.texture || this.gl !== gl) return false;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.activeTexture(gl.TEXTURE0);
    return true;
  }

  private target(gl: WebGL2RenderingContext): boolean {
    const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
    if (!width || !height) return false;
    if (!this.texture || !this.framebuffer) {
      this.texture = gl.createTexture();
      this.framebuffer = gl.createFramebuffer();
      this.size = [0, 0];
    }
    if (this.size[0] !== width || this.size[1] !== height) {
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0);
      this.size = [width, height];
    }
    return true;
  }

  private program(gl: WebGL2RenderingContext, shader: CustomRenderMethodInput["shaderData"]): WebGLProgram {
    const known = this.programs.get(shader.variantName);
    if (known) return known;
    // The texture is read top row first, like the canvas it replaces: y flipped.
    const vertex = `#version 300 es\n${shader.vertexShaderPrelude}\n${shader.define}\nin vec2 a_pos;\nvoid main() { vec4 p = projectTile(a_pos); gl_Position = vec4(p.x, -p.y, p.z, p.w); }`;
    const program = linkProgram(gl, vertex, FRAGMENT);
    this.programs.set(shader.variantName, program);
    return program;
  }

  private draw(gl: WebGL2RenderingContext, options: CustomRenderMethodInput): boolean {
    const style = (this.map as unknown as { style?: StyleLike }).style;
    const tiles = style?.tileManagers?.[SOURCE] ?? style?.sourceCaches?.[SOURCE];
    const layer = style?.getLayer(WATER_FILL);
    if (!tiles || !layer || !this.vao || !this.target(gl)) return false;
    const program = this.program(gl, options.shaderData);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.viewport(0, 0, this.size[0], this.size[1]);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindVertexArray(this.vao);
    const position = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(position);
    const at = (name: string) => gl.getUniformLocation(program, name);
    let drawn = 0;
    for (const id of tiles.getVisibleCoordinates()) {
      const tile = tiles.getTile(id);
      const bucket = tile?.getBucket(layer);
      const vertices = bucket?.layoutVertexBuffer?.buffer, indices = bucket?.indexBuffer?.buffer;
      if (!tile || !vertices || !indices || !bucket?.segments) continue;
      const data = options.getProjectionData({ tileID: { canonical: tile.tileID.canonical, wrap: tile.tileID.wrap }, applyGlobeMatrix: true } as never);
      gl.uniformMatrix4fv(at("u_projection_matrix"), false, new Float32Array(data.mainMatrix));
      gl.uniformMatrix4fv(at("u_projection_fallback_matrix"), false, new Float32Array(data.fallbackMatrix));
      gl.uniform4fv(at("u_projection_tile_mercator_coords"), data.tileMercatorCoords);
      gl.uniform4fv(at("u_projection_clipping_plane"), data.clippingPlane);
      gl.uniform4fv(at("u_projection_tile_origin"), data.tileOrigin ?? [0, 0, 0, 0]);
      gl.uniform2fv(at("u_projection_tile_origin_position"), data.tileOriginPosition ?? [0, 0]);
      gl.uniform1f(at("u_projection_transition"), data.projectionTransition);
      gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
      for (const segment of bucket.segments.get()) {
        // FillLayoutArray: a_pos as two int16 per vertex.
        gl.vertexAttribPointer(position, 2, gl.SHORT, false, 4, segment.vertexOffset * 4);
        gl.drawElements(gl.TRIANGLES, segment.primitiveLength * 3, gl.UNSIGNED_SHORT, segment.primitiveOffset * 3 * 2);
        drawn += 1;
      }
    }
    gl.disableVertexAttribArray(position);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // No water drawn yet (tiles loading): an all-black mask would hide the
    // whole colour; until then the coarse model coast holds.
    return drawn > 0;
  }

  /** The WebGL context was lost (option 1): its objects died with it. */
  contextLost() {
    this.gl = null;
    this.vao = null;
    this.texture = null;
    this.framebuffer = null;
    this.programs.clear();
    this.size = [0, 0];
    this.ready = false;
  }

  /** Frees the GPU objects; the map frees its context on remove. */
  destroy() {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      if (this.texture) gl.deleteTexture(this.texture);
      if (this.framebuffer) gl.deleteFramebuffer(this.framebuffer);
      if (this.vao) gl.deleteVertexArray(this.vao);
      for (const program of this.programs.values()) gl.deleteProgram(program);
    }
    this.contextLost();
  }
}
