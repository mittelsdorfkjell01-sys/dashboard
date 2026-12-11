import { describe, expect, it } from "vitest";
import { clusterFocus, cubicBezier, houseEase, SEPARATION_PX } from "../../public-map/clusterFocus";

const view = { width: 800, height: 600 };

describe("cluster focus (tap on a group)", () => {
  it("zooms until the closest pair stands apart, with room for a name", () => {
    // 10 px apart now: separation needs log2(30/10) ≈ 1.58 more, plus 0.5 for names.
    const focus = clusterFocus({ points: [{ x: 400, y: 300 }, { x: 410, y: 300 }], zoom: 5, maxZoom: 13, view, padding: 64 });
    const gap = 10 * 2 ** (focus.zoom - 5);
    expect(gap).toBeGreaterThanOrEqual(SEPARATION_PX);
    expect(focus.zoom).toBeCloseTo(5 + Math.log2(3) + 0.5, 5);
    expect(focus.center).toEqual({ x: 405, y: 300 });
  });

  it("never zooms so far that a spot of the group leaves the view", () => {
    // Wide group with one tight pair: separating the pair would crop the group.
    const points = [{ x: 100, y: 300 }, { x: 100.5, y: 300 }, { x: 700, y: 300 }];
    const focus = clusterFocus({ points, zoom: 4, maxZoom: 13, view, padding: 64 });
    const spread = 600 * 2 ** (focus.zoom - 4);
    expect(spread).toBeLessThanOrEqual(view.width - 2 * 64 + 1e-6);
  });

  it("goes at least one step in and stays within the deepest zoom", () => {
    const loose = clusterFocus({ points: [{ x: 390, y: 300 }, { x: 410, y: 300 }], zoom: 6, maxZoom: 13, view, padding: 64 });
    expect(loose.zoom).toBeGreaterThanOrEqual(7);
    const same = clusterFocus({ points: [{ x: 400, y: 300 }, { x: 400, y: 300 }], zoom: 11, maxZoom: 13, view, padding: 64 });
    expect(same.zoom).toBe(13);
  });

  it("ignores pairs that cannot part on this map when choosing the zoom", () => {
    // The identical pair would ask for the deepest zoom; the other spot only for a little.
    const points = [{ x: 400, y: 300 }, { x: 400, y: 300 }, { x: 415, y: 300 }];
    const focus = clusterFocus({ points, zoom: 5, maxZoom: 13, view, padding: 64 });
    expect(focus.zoom).toBeCloseTo(5 + Math.log2(2) + 0.5, 5);
  });

  it("flies as close as a single-spot tap while the whole group fits", () => {
    // Separation alone would stop near 7.1; the single-spot zoom asks for 11.
    const near = clusterFocus({ points: [{ x: 400, y: 300 }, { x: 410, y: 300 }], zoom: 5, maxZoom: 13, closeZoom: 11, view, padding: 64 });
    expect(near.zoom).toBe(11);
    // A wide group stops where it still fits, short of the single-spot zoom.
    const wide = clusterFocus({ points: [{ x: 100, y: 300 }, { x: 700, y: 300 }], zoom: 5, maxZoom: 13, closeZoom: 11, view, padding: 64 });
    expect(wide.zoom).toBeLessThan(11);
    expect(600 * 2 ** (wide.zoom - 5)).toBeLessThanOrEqual(view.width - 2 * 64 + 1e-6);
  });
});

describe("house easing", () => {
  it("starts at 0, ends at 1 and front-loads the motion", () => {
    expect(houseEase(0)).toBe(0);
    expect(houseEase(1)).toBe(1);
    expect(houseEase(0.5)).toBeGreaterThan(0.8);
    expect(cubicBezier(0, 0, 1, 1)(0.3)).toBeCloseTo(0.3, 3);
  });
});
