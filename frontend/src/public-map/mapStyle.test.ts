import { describe, expect, it } from "vitest";
import { groundStyle } from "./mapStyle";

// The floor (2026-12-06): sea and deep water resident from the start, under
// the tiles' exact water and depth, so zooming out never waits for them.
describe("groundStyle floor", () => {
  const ids = groundStyle().layers.map((layer) => layer.id);
  const at = (id: string) => ids.indexOf(id);

  it("lays the resident sea under the tiles' exact water", () => {
    expect(at("floor-sea")).toBeGreaterThan(-1);
    expect(at("floor-sea")).toBeLessThan(at("water"));
  });

  it("lays the baked deep water under the tiled depth, both above the water", () => {
    expect(at("water")).toBeLessThan(at("floor-depth"));
    expect(at("floor-depth")).toBeLessThan(at("depth"));
    expect(at("depth")).toBeLessThan(at("depth-detail"));
  });

  it("serves both floor files from the site itself, versioned by name", () => {
    const sources = groundStyle().sources as Record<string, { type: string; data?: unknown; url?: string }>;
    expect(sources["floor-sea"]).toMatchObject({ type: "geojson", data: expect.stringMatching(/^\/map-floor\/sea-v\d+\.json$/) });
    expect(sources["floor-depth"]).toMatchObject({ type: "image", url: expect.stringMatching(/^\/map-floor\/depth-v\d+\.webp$/) });
  });

  it("keeps the imagery ground without a floor", () => {
    const satellite = groundStyle({ ground: "satellite", globe: false }).layers.map((layer) => layer.id);
    expect(satellite).not.toContain("floor-sea");
  });
});
