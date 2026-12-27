import { describe, expect, it } from "vitest";
import { groundStyle } from "../../public-map/mapStyle";
import { standardStyle } from "../../components/locator/standardStyle";

// The floor (2026-12-21): sea and deep water resident from the start, under
// the tiles' exact water and depth, so zooming out never waits for them.
describe.each([
  ["/map", (theme: "light" | "dark") => groundStyle({ ground: "terrain", globe: false, depths: false }, theme), ""],
  ["Spot-Info", (theme: "light" | "dark") => standardStyle({ ground: "terrain", globe: false, depths: false }, theme), "terrain:"],
] as const)("floor on %s", (_name, style, prefix) => {
  const at = (theme: "light" | "dark", id: string) => style(theme).layers.map((layer) => layer.id).indexOf(`${prefix}${id}`);
  const depthId = "depth";

  it("lays the resident sea right under the tiles' exact water", () => {
    expect(at("light", "floor-sea")).toBeGreaterThan(-1);
    expect(at("light", "floor-sea")).toBe(at("light", "water") - 1);
  });

  it("lays the baked deep water under the tiled depth, both over the water", () => {
    expect(at("light", "water")).toBeLessThan(at("light", "floor-depth"));
    expect(at("light", "floor-depth")).toBeLessThan(at("light", depthId));
  });

  it("draws the overview depth alone below zoom 5, then hands over to the tiled tint", () => {
    const layers = style("light").layers;
    const overview = layers.find((candidate) => candidate.id === `${prefix}floor-overview`);
    const tiled = layers.find((candidate) => candidate.id === `${prefix}${depthId}`);
    expect(at("light", "floor-overview")).toBeLessThan(at("light", depthId));
    expect(at("light", "floor-depth")).toBeLessThan(at("light", "floor-overview"));
    expect(tiled?.minzoom).toBe(5);
    expect(overview?.maxzoom).toBe(5.75);
    const sources = style("dark").sources as Record<string, { tiles?: string[]; maxzoom?: number }>;
    expect(sources["floor-overview"].tiles?.[0]).toMatch(/^\/map-floor\/v\d+\/overview-dark\/\{z\}/);
    expect(sources["floor-overview"].maxzoom).toBe(5);
  });

  it("stops the baked depth where the tiled tint starts to fade (it would show through)", () => {
    const layer = style("light").layers.find((candidate) => candidate.id === `${prefix}floor-depth`);
    expect(layer?.maxzoom).toBe(7);
  });

  it("serves the floor from the site itself, in the theme's colours", () => {
    const sources = (theme: "light" | "dark") => style(theme).sources as Record<string, { type: string; data?: unknown; tiles?: string[]; maxzoom?: number }>;
    expect(sources("light")["floor-sea"]).toMatchObject({ type: "geojson", data: expect.stringMatching(/^\/map-floor\/v\d+\/sea\.json$/) });
    expect(sources("light")["floor-depth"].tiles?.[0]).toMatch(/^\/map-floor\/v\d+\/depth-light\/\{z\}/);
    expect(sources("dark")["floor-depth"].tiles?.[0]).toMatch(/^\/map-floor\/v\d+\/depth-dark\/\{z\}/);
    expect(sources("dark")["floor-depth"].maxzoom).toBe(4);
  });
});

it("keeps the imagery ground of /map without a floor", () => {
  const ids = groundStyle({ ground: "satellite", globe: false, depths: false }).layers.map((layer) => layer.id);
  expect(ids).not.toContain("floor-sea");
});

it("draws no depth on the flat Karte, but keeps the resident sea", () => {
  const ids = groundStyle({ ground: "map", globe: false, depths: false }).layers.map((layer) => layer.id);
  expect(ids).toContain("floor-sea");
  expect(ids).not.toContain("floor-depth");
  expect(ids).not.toContain("depth");
});
