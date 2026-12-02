import { describe, expect, it } from "vitest";
import { coarserTileUrls } from "./tileWarmup";

const view = { west: 9, south: 53.5, east: 11, north: 55, zoom: 8.4 };

describe("coarserTileUrls", () => {
  it("lists the next coarser levels around the view, nearest first", () => {
    const urls = coarserTileUrls("https://t/{z}/{x}/{y}.pbf", view, { tileSize: 512 });
    const zooms = urls.map((url) => Number(url.split("/")[3]));
    expect(zooms[0]).toBe(7);
    expect(new Set(zooms)).toEqual(new Set([7, 6, 5]));
    expect(zooms).toEqual([...zooms].sort((a, b) => b - a));
  });

  it("counts 256 px raster tiles one level deeper and respects min zoom and the cap", () => {
    const urls = coarserTileUrls("{z}/{x}/{y}", view, { tileSize: 256, minzoom: 7 }, 3, 5);
    expect(urls.length).toBeLessThanOrEqual(5);
    expect(urls.every((url) => [8, 7].includes(Number(url.split("/")[0])))).toBe(true);
  });
});
