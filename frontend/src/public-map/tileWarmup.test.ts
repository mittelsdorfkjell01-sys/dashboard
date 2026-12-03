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

describe("viewTileUrls / viewAround", () => {
  it("covers a phone-sized view at its own zoom, 256 px rasters one level deeper", async () => {
    const { viewAround, viewTileUrls } = await import("./tileWarmup");
    const view = viewAround(10, 54, 10, 400, 800);
    expect(view.west).toBeLessThan(10);
    expect(view.east).toBeGreaterThan(10);
    expect(view.north).toBeGreaterThan(54);
    const vector = viewTileUrls("{z}/{x}/{y}", view, { tileSize: 512 });
    expect(vector.length).toBeGreaterThan(0);
    expect(vector.length).toBeLessThanOrEqual(6);
    expect(vector.every((url) => url.startsWith("10/"))).toBe(true);
    const dem = viewTileUrls("{z}/{x}/{y}", view, { tileSize: 256, maxzoom: 15 });
    expect(dem.every((url) => url.startsWith("11/"))).toBe(true);
    // The spot's own tile is among them (x = 540 at z10 for 10 E).
    expect(vector.some((url) => url.startsWith("10/540/"))).toBe(true);
  });
});
