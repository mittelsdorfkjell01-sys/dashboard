import { describe, expect, it, vi } from "vitest";

const deepest = vi.hoisted(() => ({ level: 17 as number | undefined }));
vi.mock("./imageryCoverage", () => ({ deepestImageryLevel: vi.fn(async () => deepest.level) }));

import { followImageryZoom, imageryZoomCap } from "./imageryZoom";

/** The few map calls the zoom cap uses. */
function fakeMap(zoom: number, maxZoom: number) {
  const handlers: Array<() => void> = [];
  const map = {
    zoom, maxZoom, moving: false,
    getCenter: () => ({ lat: 23.8, lng: -15.92 }),
    getZoom: () => map.zoom,
    getMaxZoom: () => map.maxZoom,
    setMaxZoom: vi.fn((value: number) => { map.maxZoom = value; }),
    isMoving: () => map.moving,
    easeTo: vi.fn(({ zoom: next }: { zoom: number }) => { map.zoom = next; }),
    on: (_: string, handler: () => void) => { handlers.push(handler); },
    off: vi.fn(),
    moveEnd: () => handlers.forEach((handler) => handler()),
  };
  return map;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("imagery zoom cap", () => {
  it("keeps the deepest real level in use: MapLibre draws map zoom m from level round(m + 1)", () => {
    const cap = imageryZoomCap(17);
    expect(Math.round(cap + 1)).toBe(17);
    expect(Math.round(cap + 1 + 0.02)).toBe(18);
  });

  it("limits the zoom on Satellit to where the pictures go and lifts it elsewhere", async () => {
    deepest.level = 17;
    let satellite = true;
    const map = fakeMap(14, 18);
    const follow = followImageryZoom(map as never, { maxZoom: 18, active: () => satellite });
    await settle();
    expect(map.maxZoom).toBeCloseTo(imageryZoomCap(17));
    satellite = false;
    follow.refresh();
    expect(map.maxZoom).toBe(18);
    follow.dispose();
  });

  it("glides out when the map is deeper than the pictures, then holds the limit", async () => {
    deepest.level = 17;
    const map = fakeMap(18, 18);
    followImageryZoom(map as never, { maxZoom: 18, active: () => true });
    await settle();
    expect(map.easeTo).toHaveBeenCalledWith(expect.objectContaining({ zoom: imageryZoomCap(17) }));
    map.moveEnd();
    expect(map.maxZoom).toBeCloseTo(imageryZoomCap(17));
  });

  it("never goes past the map's own limit and leaves it when coverage is unknown", async () => {
    deepest.level = 20;
    const map = fakeMap(14, 18);
    followImageryZoom(map as never, { maxZoom: 18, active: () => true });
    await settle();
    expect(map.maxZoom).toBe(18);
    deepest.level = undefined;
    const other = fakeMap(14, 18);
    followImageryZoom(other as never, { maxZoom: 18, active: () => true });
    await settle();
    expect(other.maxZoom).toBe(18);
  });
});
