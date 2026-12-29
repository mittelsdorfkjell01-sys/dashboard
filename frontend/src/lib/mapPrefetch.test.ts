import { describe, expect, it } from "vitest";
import { spotMapTileUrls } from "./mapPrefetch";

describe("spotMapTileUrls", () => {
  const vector = "https://tiles.openfreemap.org/planet/20261201/{z}/{x}/{y}.pbf";
  const urls = spotMapTileUrls(vector, 10, 54, { width: 390, height: 844 });
  const zooms = (prefix: string) => new Set(urls.filter((url) => url.startsWith(prefix)).map((url) => Number(url.slice(prefix.length).split("/")[0])));

  it("warms the names both maps open on Satellit with: Lage z14 (canvas 14) and /map z10, no heights, no imagery", () => {
    expect(zooms("https://tiles.openfreemap.org/planet/20261201/")).toEqual(new Set([14, 10]));
    expect(urls.every((url) => url.startsWith("https://tiles.openfreemap.org/"))).toBe(true);
    expect(urls.some((url) => url.includes("arcgisonline"))).toBe(false);
  });

  it("stays small on a phone and asks for nothing twice", () => {
    expect(urls.length).toBeLessThanOrEqual(30);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("without the vector index it warms nothing", () => {
    expect(spotMapTileUrls(null, 10, 54, { width: 390, height: 844 })).toEqual([]);
  });
});
