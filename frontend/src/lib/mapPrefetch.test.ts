import { describe, expect, it } from "vitest";
import { publicMapStartUrls, spotMapTileUrls } from "./mapPrefetch";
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

describe("publicMapStartUrls (2026-12-24)", () => {
  const level = (urls: string[], marker: string) => new Set(urls.filter((url) => url.includes(marker)).map((url) => Number(url.split(marker)[1].split("/")[0])));

  it("warms the floor's sea, the overview depth and the relief at the levels the bare /map shows", () => {
    // Shared zoom 3.5 = canvas 2.5; rasters round it to 3: 256 px tiles one
    // level deeper (4), the 512 px relief at 3.
    const urls = publicMapStartUrls("light", { width: 1440, height: 900 });
    expect(urls[0]).toMatch(/^\/map-floor\/v\d+\/sea\.json$/);
    expect(level(urls, "/overview-paper/")).toEqual(new Set([4]));
    expect(level(urls, "/depth-paper/")).toEqual(new Set([4]));
    expect(level(urls, RELIEF_URL.split("{z}")[0])).toEqual(new Set([3]));
  });

  it("follows the theme and never fetches the heavy vector tiles", () => {
    const urls = publicMapStartUrls("dark", { width: 390, height: 844 });
    expect(urls.some((url) => url.includes("/overview-dark/"))).toBe(true);
    expect(urls.some((url) => url.includes("paper"))).toBe(false);
    expect(urls.some((url) => url.includes("openfreemap"))).toBe(false);
    expect(new Set(urls).size).toBe(urls.length);
  });
});
