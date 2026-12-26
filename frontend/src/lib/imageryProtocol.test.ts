import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("maplibre-gl", () => ({ addProtocol: vi.fn() }));

import { fetchableTileUrl, IMAGERY_URL } from "./mapTileSources";
import { __test } from "./imageryProtocol";
import { __test as coverage } from "./imageryCoverage";

const esri = (z: number, y: number, x: number) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`;

/** Esri's tilemap answer: every tile of the block present or absent. */
function tilemap(url: string, present: (z: number) => boolean | "fail"): Response {
  const [z, top, left, width, height] = url.split("/tilemap/")[1].split("/").map(Number);
  const answer = present(z);
  if (answer === "fail") throw new TypeError("Failed to fetch");
  return Response.json({ data: new Array(width * height).fill(answer ? 1 : 0), location: { left, top, width, height }, valid: true });
}

function stubBitmaps() {
  const parent = { close: vi.fn() };
  const filled = { filled: true };
  vi.stubGlobal("createImageBitmap", vi.fn(async (source: unknown) => (source instanceof Blob ? parent : filled)));
  const drawImage = vi.fn();
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage }) }) });
  return { parent, filled, drawImage };
}

describe("imagery tiles", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    __test.coarser.clear();
    coverage.blocks.clear();
  });

  it("maps the protocol address to Esri's, asking for a 404 instead of the grey tile", () => {
    expect(fetchableTileUrl(IMAGERY_URL.replace("{z}", "19").replace("{y}", "234").replace("{x}", "567"))).toBe(esri(19, 234, 567));
    expect(fetchableTileUrl("https://tiles.openfreemap.org/a/1/2/3.pbf")).toBe("https://tiles.openfreemap.org/a/1/2/3.pbf");
  });

  it("passes a real tile through untouched", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.includes("/tilemap/") ? tilemap(url, () => true) : new Response(new Uint8Array([1, 2, 3]))));
    vi.stubGlobal("fetch", fetchMock);
    const result = await __test.loadImageryTile({ url: "imagery://19/234/567" } as never, new AbortController());
    expect(fetchMock).toHaveBeenCalledWith(esri(19, 234, 567), expect.anything());
    expect(new Uint8Array(result.data as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("fills a tile Esri does not have from the right part of the next coarser one", async () => {
    // z19 missing (404 without CORS = a failed fetch), z18 there.
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/tilemap/")) return tilemap(url, (z) => z <= 18);
      if (url.includes("/tile/18/")) return new Response(new Uint8Array([9]));
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const { parent, filled, drawImage } = stubBitmaps();

    // x = 2·k + 1, y = 2·k → the quarter at column 1, row 0.
    const result = await __test.loadImageryTile({ url: "imagery://19/400/801" } as never, new AbortController());
    expect(fetchMock).toHaveBeenCalledWith(esri(18, 200, 400), expect.anything());
    expect(drawImage).toHaveBeenCalledWith(parent, 128, 0, 128, 128, 0, 0, 256, 256);
    expect(result.data).toBe(filled);
  });

  it("skips coarser levels Esri does not have either, two at most", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/tilemap/")) return tilemap(url, (z) => z <= 17);
      if (url.includes("/tile/17/")) return new Response(new Uint8Array([9]));
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const { drawImage } = stubBitmaps();
    await __test.loadImageryTile({ url: "imagery://19/401/803" } as never, new AbortController());
    // z18 is known to be missing: never asked for.
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/tile/18/"), expect.anything());
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 3 * 64, 1 * 64, 64, 64, 0, 0, 256, 256);
  });

  it("retries a tile Esri has instead of blurring it when the network drops it", async () => {
    vi.useFakeTimers();
    let tries = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/tilemap/")) return tilemap(url, () => true);
      tries += 1;
      if (tries < 3) throw new TypeError("Failed to fetch");
      return new Response(new Uint8Array([7]));
    });
    vi.stubGlobal("fetch", fetchMock);
    const pending = __test.loadImageryTile({ url: "imagery://19/234/567" } as never, new AbortController());
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(tries).toBe(3);
    expect(new Uint8Array(result.data as ArrayBuffer)).toEqual(new Uint8Array([7]));
  });

  it("fails a tile Esri has but the network never brings, without a coarser stand-in", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/tilemap/")) return tilemap(url, () => true);
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const pending = expect(__test.loadImageryTile({ url: "imagery://19/234/567" } as never, new AbortController())).rejects.toThrow(/failed to load/);
    await vi.runAllTimersAsync();
    await pending;
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/tile/18/"), expect.anything());
  });

  it("without a tilemap answer falls back to the coarser picture, and forgets the failure", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/tilemap/")) return tilemap(url, () => "fail");
      if (url.includes("/tile/18/")) return new Response(new Uint8Array([9]));
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const { filled } = stubBitmaps();
    const result = await __test.loadImageryTile({ url: "imagery://19/400/801" } as never, new AbortController());
    expect(result.data).toBe(filled);
    await Promise.resolve();
    // The failed tilemap answer is not kept.
    expect(coverage.blocks.size).toBe(0);
  });

  it("gives up after two levels instead of drawing nothing", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/tilemap/")) return tilemap(url, (z) => z <= 16);
      throw new TypeError("Failed to fetch");
    }));
    await expect(__test.loadImageryTile({ url: "imagery://19/1/1" } as never, new AbortController())).rejects.toThrow(/No imagery/);
  });

  it("does not keep a coarser tile that failed, so a later tile tries again", async () => {
    let parentUp = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/tilemap/")) return tilemap(url, (z) => z <= 18);
      if (url.includes("/tile/18/") && parentUp) return new Response(new Uint8Array([9]));
      throw new TypeError("Failed to fetch");
    }));
    const { filled } = stubBitmaps();
    await expect(__test.loadImageryTile({ url: "imagery://19/400/800" } as never, new AbortController())).rejects.toThrow();
    await Promise.resolve();
    parentUp = true;
    const result = await __test.loadImageryTile({ url: "imagery://19/400/801" } as never, new AbortController());
    expect(result.data).toBe(filled);
  });
});
