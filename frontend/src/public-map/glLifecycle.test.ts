import { describe, expect, it, vi } from "vitest";
import type { Map as MapLibreMap } from "maplibre-gl";
import { ArrowLayer } from "./ArrowLayer";
import { FieldLayer } from "./FieldLayer";
import { GlObjects } from "./overlayGl";
import { ParticleLayer } from "./ParticleLayer";
import { WaterMaskLayer } from "./waterMask";

// The layers clear their timers and frames on destroy; the test runs in Node.
vi.stubGlobal("window", globalThis);
vi.stubGlobal("cancelAnimationFrame", () => undefined);

/** A WebGL2 stand-in that counts every object made and not yet deleted. */
function countingGl() {
  const live = new Set<object>();
  let lost = false;
  const gl = new Proxy({}, {
    get(_target, prop) {
      if (prop === "isContextLost") return () => lost;
      if (prop === "drawingBufferWidth" || prop === "drawingBufferHeight") return 64;
      if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
      if (prop === "getAttribLocation") return () => 0;
      if (typeof prop === "string" && prop.startsWith("create")) return () => { const made = { made: prop }; live.add(made); return made; };
      if (typeof prop === "string" && prop.startsWith("delete")) return (object: object) => { live.delete(object); };
      if (typeof prop === "string" && /^[A-Z0-9_]+$/.test(prop)) return 1;
      return () => null;
    },
  }) as WebGL2RenderingContext;
  return {
    gl,
    get live() { return live.size; },
    /** The context dies: its objects go with it. */
    lose() { lost = true; live.clear(); },
    restore() { lost = false; },
  };
}

const map = { on() {}, off() {}, triggerRepaint() {}, getPixelRatio: () => 1, getZoom: () => 5 } as unknown as MapLibreMap;
const mask = { bind: () => false };

const layers = {
  field: () => new FieldLayer(map, mask),
  arrows: () => new ArrowLayer(map, mask),
  particles: () => new ParticleLayer(map),
  waterMask: () => new WaterMaskLayer(map, () => true),
};

describe("GL lifecycle (option 46)", () => {
  for (const [name, make] of Object.entries(layers)) {
    it(`${name} frees every GL object it made, shaders included`, () => {
      const counter = countingGl();
      const layer = make();
      layer.onAdd(map, counter.gl);
      // The water mask makes its target on the first frame.
      if (layer instanceof WaterMaskLayer) (layer as unknown as { target(gl: WebGL2RenderingContext): boolean }).target(counter.gl);
      expect(counter.live).toBeGreaterThan(0);
      expect(layer.objects.live).toBe(counter.live);
      layer.destroy();
      expect(counter.live).toBe(0);
      expect(layer.objects.live).toBe(0);
    });

    it(`${name} builds afresh after a lost context and still frees all`, () => {
      const counter = countingGl();
      const layer = make();
      layer.onAdd(map, counter.gl);
      counter.lose();
      layer.contextLost();
      expect(layer.objects.live).toBe(0);
      counter.restore();
      layer.onAdd(map, counter.gl);
      expect(counter.live).toBeGreaterThan(0);
      layer.destroy();
      expect(counter.live).toBe(0);
    });
  }

  it("frees one object at once and never twice", () => {
    const counter = countingGl();
    const objects = new GlObjects();
    objects.attach(counter.gl);
    const a = objects.texture();
    objects.buffer();
    objects.free(a);
    objects.free(a);
    expect(counter.live).toBe(1);
    expect(objects.liveOf("texture")).toBe(0);
    objects.release(true);
    expect(counter.live).toBe(0);
  });
});
