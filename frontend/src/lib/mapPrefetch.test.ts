import { describe, expect, it } from "vitest";
import { spotMapTileUrls } from "./mapPrefetch";
import { RELIEF_URL } from "./mapTileSources";

describe("spotMapTileUrls", () => {
  const vector = "https://tiles.openfreemap.org/planet/20261201/{z}/{x}/{y}.pbf";
  const urls = spotMapTileUrls(vector, 10, 54, { width: 390, height: 844 });
  const zooms = (prefix: string) => new Set(urls.filter((url) => url.startsWith(prefix)).map((url) => Number(url.slice(prefix.length).split("/")[0])));

  it("warms what both maps open on: Lage on Luftbild (names z14 for canvas 14, no heights) and /map (z10, relief z10)", () => {
    expect(zooms("https://tiles.openfreemap.org/planet/20261201/")).toEqual(new Set([14, 10]));
    expect(zooms(RELIEF_URL.split("{z}")[0])).toEqual(new Set([10]));
    expect(urls.some((url) => url.includes("arcgisonline"))).toBe(false);
  });

  it("stays small on a phone and asks for nothing twice", () => {
    expect(urls.length).toBeLessThanOrEqual(30);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("without the vector index it still warms the heights", () => {
    const heights = spotMapTileUrls(null, 10, 54, { width: 390, height: 844 });
    expect(heights.length).toBeGreaterThan(0);
    expect(heights.every((url) => url.startsWith(RELIEF_URL.split("{z}")[0]))).toBe(true);
  });
});
