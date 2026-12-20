import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ addProtocol: vi.fn() }));

import { fetchableTileUrl, IMAGERY_URL } from "./mapTileSources";
import { __test } from "./imageryProtocol";

const esri = (z: number, y: number, x: number) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`;

describe("imagery tiles", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); __test.coarser.clear(); });

  it("maps the protocol address to Esri's, asking for a 404 instead of the grey tile", () => {
    expect(fetchableTileUrl(IMAGERY_URL.replace("{z}", "19").replace("{y}", "234").replace("{x}", "567"))).toBe(esri(19, 234, 567));
    expect(fetchableTileUrl("https://tiles.openfreemap.org/a/1/2/3.pbf")).toBe("https://tiles.openfreemap.org/a/1/2/3.pbf");
  });

  it("passes a real tile through untouched", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal("fetch", fetchMock);
    const result = await __test.loadImageryTile({ url: "imagery://19/234/567" } as never, new AbortController());
    expect(fetchMock).toHaveBeenCalledWith(esri(19, 234, 567), expect.anything());
    expect(new Uint8Array(result.data as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("fills a missing tile from the right part of the next coarser one that exists", async () => {
    // z19 and z18 missing (404 without CORS = a failed fetch), z17 there.
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/tile/17/")) return new Response(new Uint8Array([9]));
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const parent = { close: vi.fn() };
    const filled = { filled: true };
    vi.stubGlobal("createImageBitmap", vi.fn(async (source: unknown) => (source instanceof Blob ? parent : filled)));
    const drawImage = vi.fn();
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage }) }) });

    // x = 4·k + 3, y = 4·k + 1 → the quarter-quarter at column 3, row 1.
    const result = await __test.loadImageryTile({ url: "imagery://19/401/803" } as never, new AbortController());
    expect(fetchMock).toHaveBeenCalledWith(esri(17, 100, 200), expect.anything());
    expect(drawImage).toHaveBeenCalledWith(parent, 3 * 64, 1 * 64, 64, 64, 0, 0, 256, 256);
    expect(result.data).toBe(filled);
  });

  it("gives up after four levels instead of drawing nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(__test.loadImageryTile({ url: "imagery://19/1/1" } as never, new AbortController())).rejects.toThrow(/No imagery/);
  });
});
