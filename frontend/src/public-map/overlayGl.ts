import type { Map as MapLibreMap } from "maplibre-gl";
import { t } from "i18next";

/**
 * Shared WebGL plumbing for the weather layers that live INSIDE the ground
 * map since stage 2 (2026-12-05): colour field, particles and arrows are
 * MapLibre custom layers drawing into the map's own WebGL2 context, between
 * the ground and the place names. Before they were three canvases stacked
 * over the ground, which needed a second, transparent MapLibre map for the
 * names and spots on top.
 *
 * All three work in screen space (CSS pixels from `map.project`), so they
 * look exactly as the canvases did, flat and on the globe.
 */

export const WEATHER_LAYER = { field: "swd-field", particles: "swd-particles", arrows: "swd-arrows" } as const;

function compile(gl: WebGL2RenderingContext, kind: number, source: string) {
  const shader = gl.createShader(kind);
  if (!shader) throw new Error(t("map.webglResources"));
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "WebGL shader failed.");
  return shader;
}

export function linkProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error(t("map.webglResources"));
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "WebGL link failed.");
  return program;
}

/** The map's size in CSS pixels and its pixel ratio, read from the drawing
 *  buffer so it always matches the frame being drawn. */
export function screenOf(map: MapLibreMap, gl: WebGL2RenderingContext) {
  const ratio = map.getPixelRatio();
  return { width: gl.drawingBufferWidth / ratio, height: gl.drawingBufferHeight / ratio, ratio };
}

/** The state every weather layer draws with: premultiplied colour over the
 *  ground, no depth or stencil (the globe leaves a depth buffer behind). */
/** `depth`: test against MapLibre's depth (terrain, 3D houses) without writing it, in the depth range MapLibre set for a "3d" layer. */
export function overlayState(gl: WebGL2RenderingContext, depth = false) {
  if (depth) {
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false);
  } else gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.CULL_FACE);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
}

/** Quad indices (0 1 2, 2 1 3 per quad) for `quads` quads, grown on demand. */
export class QuadIndex {
  private buffer: WebGLBuffer | null = null;
  private capacity = 0;

  bind(gl: WebGL2RenderingContext, quads: number) {
    if (!this.buffer) this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffer);
    if (quads <= this.capacity) return;
    const capacity = Math.max(1024, 2 ** Math.ceil(Math.log2(quads)));
    const indices = new Uint32Array(capacity * 6);
    for (let quad = 0; quad < capacity; quad += 1) {
      const v = quad * 4, i = quad * 6;
      indices[i] = v; indices[i + 1] = v + 1; indices[i + 2] = v + 2;
      indices[i + 3] = v + 2; indices[i + 4] = v + 1; indices[i + 5] = v + 3;
    }
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    this.capacity = capacity;
  }

  destroy(gl: WebGL2RenderingContext) {
    if (this.buffer) gl.deleteBuffer(this.buffer);
    this.forget();
  }

  /** The context was lost: the buffer died with it. */
  forget() {
    this.buffer = null;
    this.capacity = 0;
  }
}

/**
 * The hidden water-mask map's picture (white = sea) as a texture in the
 * ground map's context. It is uploaded once per mask frame, not per ground
 * frame: the field and the arrows both sample the same texture. The arrows
 * used to copy the mask back to the CPU (`getImageData`) on every redraw.
 */
export class WaterMaskTexture {
  private texture: WebGLTexture | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private dirty = true;

  constructor(private readonly canvas: () => HTMLCanvasElement | null) {}

  /** The mask map has drawn a new frame. */
  markDirty() { this.dirty = true; }

  /** Binds the mask to `unit`; false when there is no mask to bind. */
  bind(gl: WebGL2RenderingContext, unit: number): boolean {
    const canvas = this.canvas();
    if (!canvas || canvas.width === 0 || canvas.height === 0) return false;
    if (!this.texture || this.gl !== gl) {
      this.gl = gl;
      this.texture = gl.createTexture();
      this.dirty = true;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    if (this.dirty) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      this.dirty = false;
    }
    gl.activeTexture(gl.TEXTURE0);
    return true;
  }

  /** The ground's context was lost: the texture died with it (option 1). */
  contextLost() {
    this.texture = null;
    this.gl = null;
    this.dirty = true;
  }

  destroy() {
    if (this.gl && this.texture) this.gl.deleteTexture(this.texture);
    this.texture = null;
    this.gl = null;
    this.dirty = true;
  }
}
