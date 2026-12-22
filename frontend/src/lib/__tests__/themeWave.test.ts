import { describe, expect, it } from "vitest";
import { wavePolygon } from "../themeWave";

const points = (polygon: string) =>
  polygon.slice("polygon(".length, -1).split(",").map((pair) => pair.split(" ").map(parseFloat));

describe("wavePolygon", () => {
  it("gives both ends of the wave the same number of points, so they can morph", () => {
    expect(points(wavePolygon(390, 844, 860, -195))).toHaveLength(points(wavePolygon(390, 844, -16, 0)).length);
  });

  it.each([320, 390, 639])("covers a %ipx wide screen fully when up, not at all when down", (width) => {
    const edge = (polygon: string) => points(polygon).slice(0, -2);
    const up = edge(wavePolygon(width, 844, -16, 0));
    const down = edge(wavePolygon(width, 844, 860, -195));
    for (const rim of [up, down]) {
      expect(rim[0][0]).toBeLessThanOrEqual(0);
      expect(rim[rim.length - 1][0]).toBeGreaterThanOrEqual(width);
    }
    expect(Math.max(...up.map(([, y]) => y))).toBeLessThan(0);
    expect(Math.min(...down.map(([, y]) => y))).toBeGreaterThan(844);
  });
});
