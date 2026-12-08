import { describe, expect, it } from "vitest";
import { parseRgb, rasterInkScale, type RasterPalette } from "../Climatology";
import { WIND_BINS } from "../../../lib/windScale";

// The resolved site tokens (index.css, light and dark).
const LIGHT: RasterPalette = { band: [0xef, 0xea, 0xe2], ink: [0x24, 0x1c, 0x17], page: [0xf8, 0xf6, 0xf2] };
const DARK: RasterPalette = { band: [0x14, 0x18, 0x1c], ink: [0xf1, 0xed, 0xe7], page: [0x0e, 0x11, 0x14] };

function lum([r, g, b]: [number, number, number]) {
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function ratio(a: [number, number, number], b: [number, number, number]) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const mix = (a: [number, number, number], b: [number, number, number], s: number) =>
  a.map((c, i) => Math.round(c * s + b[i] * (1 - s))) as [number, number, number];

describe("parseRgb", () => {
  it("reads hex and rgb() and rejects anything else", () => {
    expect(parseRgb(" #4A8159 ")).toEqual([74, 129, 89]);
    expect(parseRgb("rgb(1, 2, 3)")).toEqual([1, 2, 3]);
    expect(parseRgb("var(--x)")).toBeNull();
  });
});

describe("rasterInkScale", () => {
  for (const [name, palette] of [["light", LIGHT], ["dark", DARK]] as const) {
    it(`keeps every raster depth at ≥ 4.5:1 for every wind hue (${name})`, () => {
      for (const { hex } of WIND_BINS) {
        const scale = rasterInkScale(hex, palette);
        expect(scale.maxMix).toBeGreaterThan(14);
        for (let m = 14; m <= scale.maxMix; m += 1) {
          const ground = mix(parseRgb(hex)!, palette.band, m / 100);
          const ink = scale.inkFor(m) === "page" ? palette.page : palette.ink;
          expect(ratio(ink, ground)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  it("compresses only hues that need it", () => {
    // 15–20 kn green failed axe at full depth (3.65:1) — it must stop earlier.
    expect(rasterInkScale("#4A8159", LIGHT).maxMix).toBeLessThan(100);
    // The pale 0–5 kn blue reads under dark ink all the way.
    expect(rasterInkScale("#A9B7C2", LIGHT).maxMix).toBe(100);
  });
});
