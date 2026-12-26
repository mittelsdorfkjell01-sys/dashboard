import { describe, expect, it } from "vitest";
import { followProgress, MORPH_SMOOTH_MS } from "../searchMorph";

describe("followProgress", () => {
  it("glides towards the scroll and lands exactly on it", () => {
    const half = followProgress(0, 1, MORPH_SMOOTH_MS);
    expect(half).toBeGreaterThan(0.6);
    expect(half).toBeLessThan(0.7);
    let shown = 0;
    for (let frame = 0; frame < 120 && shown !== 1; frame += 1) shown = followProgress(shown, 1, 16);
    expect(shown).toBe(1);
    expect(followProgress(0.4, 0.4, 16)).toBe(0.4);
    expect(followProgress(0.5, 0.2, 0)).toBe(0.5);
  });
});
