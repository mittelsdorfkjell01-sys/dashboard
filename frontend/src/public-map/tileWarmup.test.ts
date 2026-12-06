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

describe("coarserTileUrls, 2026-12-06 fixes", () => {
  const tile = (url: string) => url.split("/").map(Number) as [number, number, number];

  it("keeps the centre when the budget cuts a level (it used to fill rows from the top)", () => {
    const all = coarserTileUrls("{z}/{x}/{y}", view, { tileSize: 512 }, 1, 999);
    const cut = coarserTileUrls("{z}/{x}/{y}", view, { tileSize: 512 }, 1, 1);
    const [, cx, cy] = tile(coarserTileUrls("{z}/{x}/{y}", { ...view, west: 10, east: 10, south: 54.25, north: 54.25 }, { tileSize: 512 }, 1, 1)[0]);
    expect(all.length).toBeGreaterThan(1);
    expect(tile(cut[0])).toEqual([7, cx, cy]);
  });

  it("spreads a source capped by its maxzoom from the view's own level", () => {
    // A view at zoom 10, a source that stops at 8: its level 7 lies three
    // levels out and must cover eight times the view, not twice.
    const deep = { west: 10, south: 54.3, east: 10.9, north: 54.6, zoom: 10.2 };
    const capped = coarserTileUrls("{z}/{x}/{y}", deep, { tileSize: 512, maxzoom: 8 }, 1, 999);
    const uncapped = coarserTileUrls("{z}/{x}/{y}", { ...deep, zoom: 8.2 }, { tileSize: 512 }, 1, 999);
    expect(capped.every((url) => url.startsWith("7/"))).toBe(true);
    expect(capped.length).toBeGreaterThan(uncapped.length);
  });

  it("adds the neighbour ring relief shading loads for height tiles", () => {
    const plain = coarserTileUrls("{z}/{x}/{y}", view, { tileSize: 512 }, 1, 999);
    const heights = coarserTileUrls("{z}/{x}/{y}", view, { tileSize: 512, heights: true }, 1, 999);
    expect(heights.length).toBeGreaterThan(plain.length);
    expect(plain.every((url) => heights.includes(url))).toBe(true);
  });

  it("stops at the floor level, never warming the whole earth's single tiles", () => {
    const urls = coarserTileUrls("{z}/{x}/{y}", view, { tileSize: 512 }, 12, 999);
    expect(Math.min(...urls.map((url) => tile(url)[0]))).toBe(2);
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
