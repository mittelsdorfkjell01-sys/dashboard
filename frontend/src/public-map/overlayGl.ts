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
  const shaders = [compile(gl, gl.VERTEX_SHADER, vertex), compile(gl, gl.FRAGMENT_SHADER, fragment)];
  for (const shader of shaders) gl.attachShader(program, shader);
  gl.linkProgram(program);
  // The program keeps what it needs: the shaders go (2026-12-29, option 46;
  // before, every program left its two shaders behind until the context died).
  for (const shader of shaders) { gl.detachShader(program, shader); gl.deleteShader(shader); }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(log || "WebGL link failed.");
  }
  return program;
}

type GlKind = "texture" | "buffer" | "vertexArray" | "framebuffer" | "program";

/**
 * The GL lifecycle every weather layer shares (option 46, 2026-12-29): each
 * object a layer makes goes through here, so one `release` frees all of them
 * on destroy, or forgets all of them after a lost context (they died with it)
 * — no layer keeps its own list of what to delete. `live` counts them, for
 * the leak tests.
 */
export class GlObjects {
  private gl: WebGL2RenderingContext | null = null;
  private readonly objects = new Map<object, GlKind>();

  /** The context the objects are made in (onAdd). */
  attach(gl: WebGL2RenderingContext) { this.gl = gl; }
  get context(): WebGL2RenderingContext | null { return this.gl; }
  /** How many objects are alive, per kind and in all. */
  get live(): number { return this.objects.size; }
  liveOf(kind: GlKind): number { let count = 0; for (const made of this.objects.values()) if (made === kind) count += 1; return count; }

  texture(): WebGLTexture { return this.keep(this.use().createTexture(), "texture"); }
  buffer(): WebGLBuffer { return this.keep(this.use().createBuffer(), "buffer"); }
  vertexArray(): WebGLVertexArrayObject { return this.keep(this.use().createVertexArray(), "vertexArray"); }
  framebuffer(): WebGLFramebuffer { return this.keep(this.use().createFramebuffer(), "framebuffer"); }
  program(vertex: string, fragment: string): WebGLProgram { return this.keep(linkProgram(this.use(), vertex, fragment), "program"); }

  /** Deletes one object now (an evicted tile texture). */
  free(object: object | null | undefined) {
    if (!object) return;
    const kind = this.objects.get(object);
    if (!kind) return;
    this.objects.delete(object);
    const gl = this.gl;
    if (gl && !gl.isContextLost()) remove(gl, kind, object);
  }

  /** `free`: delete every object (destroy); otherwise only forget them, the
   *  lost context took them along. Either way the layer starts afresh. */
  release(free: boolean) {
    const gl = this.gl;
    if (free && gl && !gl.isContextLost()) for (const [object, kind] of this.objects) remove(gl, kind, object);
    this.objects.clear();
    this.gl = null;
  }

  private use(): WebGL2RenderingContext {
    if (!this.gl) throw new Error(t("map.webglResources"));
    return this.gl;
  }

  private keep<T extends object>(object: T | null, kind: GlKind): T {
    if (!object) throw new Error(t("map.webglResources"));
    this.objects.set(object, kind);
    return object;
  }
}

function remove(gl: WebGL2RenderingContext, kind: GlKind, object: object) {
  if (kind === "texture") gl.deleteTexture(object as WebGLTexture);
  else if (kind === "buffer") gl.deleteBuffer(object as WebGLBuffer);
  else if (kind === "vertexArray") gl.deleteVertexArray(object as WebGLVertexArrayObject);
  else if (kind === "framebuffer") gl.deleteFramebuffer(object as WebGLFramebuffer);
  else gl.deleteProgram(object as WebGLProgram);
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

  constructor(private readonly objects: GlObjects) {}

  bind(gl: WebGL2RenderingContext, quads: number) {
    if (!this.buffer) this.buffer = this.objects.buffer();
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

  /** The layer's objects were released (destroy or a lost context). */
  forget() {
    this.buffer = null;
    this.capacity = 0;
  }
}
