import { describe, expect, it } from "vitest";
import { gustReachPx, roseSvg } from "../rose";

describe("locator rose", () => {
  it("lets the gust window reach past the circle by the gusts' share, capped", () => {
    expect(gustReachPx(18, 18)).toBe(0);
    expect(gustReachPx(20, 25)).toBeCloseTo(27, 0);
    expect(gustReachPx(10, 40)).toBe(48);
    expect(gustReachPx(null, 25)).toBe(0);
    expect(gustReachPx(0, 5)).toBe(0);
  });

  it("draws wind window, gust window and swell cone from their directions", () => {
    const svg = roseSvg({ windDir: 250, wind: 18, gust: 26, swellDir: 290 });
    expect(svg).toContain('data-rose="wind"');
    expect(svg).toContain('data-rose="swell"');
    expect(svg).toContain('stroke-dasharray="4 3"');
    // Both cones start at the spot in the centre.
    expect(svg.match(/d="M160 160 /g)).toHaveLength(3);
  });

  it("leaves out what the forecast does not carry", () => {
    const svg = roseSvg({ windDir: 90, wind: 15, gust: null, swellDir: null });
    expect(svg).toContain('data-rose="wind"');
    expect(svg).not.toContain('data-rose="swell"');
    expect(svg).not.toContain("stroke-dasharray");
  });
});
