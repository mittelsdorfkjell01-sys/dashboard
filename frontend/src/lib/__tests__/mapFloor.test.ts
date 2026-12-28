import { describe, expect, it } from "vitest";
import { groundStyle } from "../../public-map/mapStyle";
import { plainMapStyle, standardStyle } from "../../components/locator/standardStyle";

// The floor (2026-12-21): the sea resident from the start, under the tiles'
// exact water, so zooming out never waits for it. Since 2026-12-28 it holds
// the sea alone (the depth tint went with Gelände).
describe.each([
  ["/map Meeresboden", () => groundStyle({ ground: "seafloor", globe: false, depths: false }), "", "water-under"],
  ["Spot-Info Meeresboden", () => standardStyle({ ground: "seafloor", globe: false, depths: false }), "sea:", "water-under"],
  ["the rose's map", () => plainMapStyle(), "", "water"],
] as const)("floor on %s", (_name, style, prefix, water) => {
  const at = (id: string) => style().layers.map((layer) => layer.id).indexOf(`${prefix}${id}`);

  it("lays the resident sea right under the tiles' exact water", () => {
    expect(at("floor-sea")).toBeGreaterThan(-1);
    expect(at("floor-sea")).toBe(at(water) - 1);
  });

  it("serves the sea from the site itself, and nothing else", () => {
    const sources = style().sources as Record<string, { type: string; data?: unknown }>;
    expect(sources["floor-sea"]).toMatchObject({ type: "geojson", data: expect.stringMatching(/^\/map-floor\/v\d+\/sea\.json$/) });
    expect(Object.keys(sources).filter((id) => id.startsWith("floor-"))).toEqual(["floor-sea"]);
  });
});

it("keeps the imagery ground of /map without a floor", () => {
  const ids = groundStyle({ ground: "satellite", globe: false, depths: false }).layers.map((layer) => layer.id);
  expect(ids).not.toContain("floor-sea");
});
