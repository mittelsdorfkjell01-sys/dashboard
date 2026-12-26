import { afterEach, describe, expect, it, vi } from "vitest";
import { __test, deepestImageryLevel, imageryTileExists } from "./imageryCoverage";

/** A tilemap that has every tile down to `deepest`, or fails on some levels. */
function stubTilemap(deepest: number, failing: number[] = []) {
  const fetchMock = vi.fn(async (url: string) => {
    const [z, top, left, width, height] = url.split("/tilemap/")[1].split("/").map(Number);
    if (failing.includes(z)) throw new TypeError("Failed to fetch");
    return Response.json({ data: new Array(width * height).fill(z <= deepest ? 1 : 0), location: { left, top, width, height }, valid: true });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("imagery coverage", () => {
  afterEach(() => { vi.unstubAllGlobals(); __test.blocks.clear(); });

  it("reads one tile out of Esri's block answer, row by row", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      // 2 × 2 block at (left 64, top 32): only the bottom-left tile exists.
      data: [0, 0, 1, 0], location: { left: 64, top: 32, width: 2, height: 2 }, valid: true,
    })));
    expect(await imageryTileExists(18, 64, 33)).toBe(true);
    __test.blocks.clear();
    expect(await imageryTileExists(18, 65, 33)).toBe(false);
  });

  it("asks once per block of 32 × 32 tiles", async () => {
    const fetchMock = stubTilemap(19);
    await Promise.all([imageryTileExists(19, 100, 200), imageryTileExists(19, 101, 201), imageryTileExists(19, 127, 223)]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/tilemap\/19\/192\/96\/32\/32$/);
  });

  it("knows the overview levels without asking", async () => {
    const fetchMock = stubTilemap(0);
    expect(await imageryTileExists(13, 1, 1)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("finds the deepest level with pictures at a point (Dakhla: z17)", async () => {
    stubTilemap(17);
    expect(await deepestImageryLevel(23.8, -15.92)).toBe(17);
  });

  it("gives no level when the levels above the first picture are unknown", async () => {
    stubTilemap(17, [19]);
    expect(await deepestImageryLevel(23.8, -15.92)).toBeUndefined();
    __test.blocks.clear();
    // Unknown only below a real picture does not matter.
    stubTilemap(19, [15]);
    expect(await deepestImageryLevel(23.8, -15.92)).toBe(19);
  });

  it("finds the tile of a point like Esri's grid", () => {
    // Tarifa at z17 (checked against Esri's tile service).
    const [x, y] = __test.tileAt(36.03, -5.62, 17);
    expect(x).toBe(Math.floor(((-5.62 + 180) / 360) * 2 ** 17));
    expect(y).toBeGreaterThan(0);
  });
});
