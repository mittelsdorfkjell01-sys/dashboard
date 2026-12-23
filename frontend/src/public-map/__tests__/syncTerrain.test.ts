import { describe, expect, it, vi } from "vitest";
import type { Map as MapLibreMap } from "maplibre-gl";
import { isSoftwareRendered, syncTerrain, TERRAIN_SOURCE } from "../mapStyle";

const UNMASKED_RENDERER_WEBGL = 0x9246;
const RENDERER = 0x1f01;

/** A map whose canvas reports the given WebGL renderer. */
function fakeMap(renderer: string, { pitch = 55, globe = false } = {}) {
  const gl = {
    RENDERER,
    getExtension: (name: string) => (name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL } : null),
    getParameter: (key: number) => (key === UNMASKED_RENDERER_WEBGL ? renderer : "WebKit WebGL"),
  };
  const canvas = { getContext: vi.fn((type: string) => (type === "webgl2" ? gl : null)) };
  let terrain: unknown = null;
  const map = {
    getCanvas: () => canvas,
    getPitch: () => pitch,
    getProjection: () => ({ type: globe ? "globe" : "mercator" }),
    getSource: (id: string) => (id === TERRAIN_SOURCE ? {} : undefined),
    getTerrain: () => terrain,
    setTerrain: vi.fn((next: unknown) => { terrain = next; }),
  };
  return { map: map as unknown as MapLibreMap & { setTerrain: typeof map.setTerrain }, canvas };
}

describe("syncTerrain (N05 Gelände 3D)", () => {
  it("puts the tilted view on terrain with a GPU", () => {
    const { map } = fakeMap("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)");
    syncTerrain(map);
    expect(map.setTerrain).toHaveBeenCalledWith(expect.objectContaining({ source: TERRAIN_SOURCE }));
  });

  it("keeps the tilted view flat without a GPU", () => {
    for (const renderer of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)", "llvmpipe (LLVM 15.0.7, 256 bits)", "Microsoft Basic Render Driver"]) {
      const { map } = fakeMap(renderer);
      expect(isSoftwareRendered(map)).toBe(true);
      syncTerrain(map);
      expect(map.setTerrain).not.toHaveBeenCalled();
    }
  });

  it("asks the canvas only once", () => {
    const { map, canvas } = fakeMap("Apple M2");
    isSoftwareRendered(map);
    isSoftwareRendered(map);
    expect(canvas.getContext).toHaveBeenCalledTimes(1);
  });

  it("never tilts the globe onto terrain", () => {
    const { map } = fakeMap("Apple M2", { globe: true });
    syncTerrain(map);
    expect(map.setTerrain).not.toHaveBeenCalled();
  });
});
