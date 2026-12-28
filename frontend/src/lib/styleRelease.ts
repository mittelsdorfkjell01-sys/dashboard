import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Frees GPU textures MapLibre (6.22) leaves behind when a style is replaced
 * (option 6, 2026-12-28, found with a texture count over 50 switches):
 *
 * - `Style.destroy()` drops its LineAtlas (line dashes) without deleting the
 *   atlas texture: one per style.
 * - `color-relief` layers (the seafloor) have no onRemove: their two colour
 *   ramp textures stay: two per layer and style.
 *
 * Call right before `map.setStyle(…, { diff: false })`. It reaches into
 * MapLibre internals and does nothing when they are not there (a newer
 * MapLibre that fixed it, or renamed them).
 */
type Destroyable = { destroy?: () => void };
type Internals = {
  style?: {
    lineAtlas?: { texture?: WebGLTexture | null };
    _layers?: Record<string, { type?: string; colorRampTextures?: { elevationTexture?: Destroyable; colorTexture?: Destroyable } }>;
  };
  painter?: { context?: { gl?: WebGL2RenderingContext | WebGLRenderingContext } };
};

export function releaseStyleTextures(map: MapLibreMap): void {
  const internals = map as unknown as Internals;
  const gl = internals.painter?.context?.gl;
  const style = internals.style;
  if (!gl || !style || gl.isContextLost()) return;
  const atlas = style.lineAtlas;
  if (atlas?.texture) {
    gl.deleteTexture(atlas.texture);
    atlas.texture = null;
  }
  for (const layer of Object.values(style._layers ?? {})) {
    if (layer.type !== "color-relief" || !layer.colorRampTextures) continue;
    layer.colorRampTextures.elevationTexture?.destroy?.();
    layer.colorRampTextures.colorTexture?.destroy?.();
    layer.colorRampTextures = undefined;
  }
}
