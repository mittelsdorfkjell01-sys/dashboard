import { describe, expect, it } from "vitest";
import { coarserTileUrls, viewAround, viewTileUrls } from "./tileWarmup";

const view = { west: 9, south: 53.5, east: 11, north: 55, zoom: 8.4 };
const tile = (url: string) => url.split("/").map(Number) as [number, number, number];
const zooms = (urls: string[]) => urls.map((url) => tile(url)[0]);

describe("coarserTileUrls", () => {
  it("lists the next coarser levels around the view, nearest first", () => {
    const urls = coarserTileUrls("https://t/{z}/{x}/{y}.pbf", view, { tileSize: 512 });
    const levels = urls.map((url) => Number(url.split("/")[3]));
    expect(levels[0]).toBe(7);
    expect(new Set(levels)).toEqual(new Set([7, 6, 5]));
    expect(levels).toEqual([...levels].sort((a, b) => b - a));
  });

  it("counts 256 px raster tiles one level deeper and respects min zoom and the cap", () => {
    const urls = coarserTileUrls("{z}/{x}/{y}", view, { tileSize: 256, minzoom: 7 }, 3, 5);
    expect(urls.length).toBeLessThanOrEqual(5);
    expect(urls.every((url) => [8, 7].includes(tile(url)[0]))).toBe(true);
  });
});

describe("coarserTileUrls, all the way out (2026-12-21)", () => {
  // A phone-sized Lage map at a spot (Kiel, canvas zoom 14).
  const spot = viewAround(10.15, 54.4, 14, 400, 300);

  it("starts each level at its centre, so a cut budget drops the rim", () => {
    const urls = coarserTileUrls("{z}/{x}/{y}", { ...view, zoom: 10.4 }, { tileSize: 512 }, 1, 1);
    const centre = coarserTileUrls("{z}/{x}/{y}", { west: 10, east: 10, south: 54.25, north: 54.25, zoom: 10.4 }, { tileSize: 512 }, 1, 1);
    expect(urls[0]).toBe(centre[0]);
  });

  it("goes out to zoom 2, or to the map's own minimum", () => {
    const urls = coarserTileUrls("{z}/{x}/{y}", spot, { tileSize: 512 }, 24, 999);
    expect(Math.min(...zooms(urls))).toBe(2);
    expect(new Set(zooms(urls)).size).toBe(12);
    const map15 = coarserTileUrls("{z}/{x}/{y}", spot, { tileSize: 512, minViewZoom: 1.5 }, 24, 999);
    expect(Math.min(...zooms(map15))).toBe(1);
  });

  it("covers the full span of a level in Mercator, also far from the equator", () => {
    // Three levels out, a view at 60 N covers eight times its height: the
    // rows at its rim used to be cut, latitude scaled as if it were linear.
    const north = viewAround(10, 60, 9, 1280, 800);
    const out3 = coarserTileUrls("{z}/{x}/{y}", north, { tileSize: 512 }, 3, 999).filter((url) => url.startsWith("6/"));
    const shown = viewTileUrls("{z}/{x}/{y}", viewAround(10, 60, 6, 1280, 800), { tileSize: 512 }, 999);
    expect(shown.length).toBeGreaterThan(4);
    expect(out3).toEqual(expect.arrayContaining(shown));
  });

  it("warms the depth from a spot, though its layer stops at zoom 10 and its tiles at 8", () => {
    const depth = { tileSize: 256, maxzoom: 8, raster: true, layerMaxzoom: 10 };
    const urls = coarserTileUrls("{z}/{x}/{y}", spot, depth, 24, 999);
    expect(Math.max(...zooms(urls))).toBe(8);
    // 256 px tiles: view zoom 2 shows level 3.
    expect(Math.min(...zooms(urls))).toBe(3);
    // Level 8 is shown out to view zoom 7 (and half a zoom more, rounded):
    // it must cover that wide view, not the spot's.
    const level8 = urls.filter((url) => url.startsWith("8/"));
    const wide = viewTileUrls("{z}/{x}/{y}", viewAround(10.15, 54.4, 7, 400, 300), { tileSize: 256, maxzoom: 8 }, 999);
    expect(level8.length).toBeGreaterThanOrEqual(wide.length);
  });

  it("skips a source while its layer is not drawn on the way", () => {
    const depth = { tileSize: 256, maxzoom: 8, layerMaxzoom: 10 };
    expect(coarserTileUrls("{z}/{x}/{y}", spot, depth, 3, 999)).toEqual([]);
  });

  it("stays within the budget of 600 for a full-HD map at a spot", () => {
    const desktop = viewAround(10.15, 54.4, 14, 1920, 1080);
    for (const source of [{ tileSize: 512 }, { tileSize: 512, maxzoom: 11, raster: true }, { tileSize: 256, maxzoom: 8, raster: true, layerMaxzoom: 10 }]) {
      const urls = coarserTileUrls("{z}/{x}/{y}", desktop, source, 24, 9999);
      expect(urls.length).toBeLessThan(600);
    }
  });
});

describe("viewTileUrls / viewAround", () => {
  it("covers a phone-sized view at its own zoom, 256 px rasters one level deeper", async () => {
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

describe("coarserTileUrls, a layer that starts late (2026-12-24)", () => {
  it("skips the levels of view zooms below the layer's own minimum", () => {
    // The tiled depth starts at map zoom 5: zooming out from 8, only view
    // zooms 7, 6 and 5 need its tiles; below, the floor's overview draws.
    const at8 = viewAround(10, 54, 8.2, 1280, 800);
    const depth = { tileSize: 256, maxzoom: 8, raster: true, layerMaxzoom: 10, layerMinzoom: 5 };
    const urls = coarserTileUrls("{z}/{x}/{y}", at8, depth, 24, 9999);
    expect(Math.min(...zooms(urls))).toBe(6);
    expect(coarserTileUrls("{z}/{x}/{y}", viewAround(10, 54, 5.5, 1280, 800), depth, 24, 9999)).toEqual([]);
  });
});
