import { describe, expect, it } from "vitest";
import { NEAR_FAR_PX, NEAR_FULL_PX, nearness } from "../backGlyphNear";

describe("nearness", () => {
  it("is 0 from 72px away and 1 on the target", () => {
    expect(nearness(NEAR_FAR_PX)).toBe(0);
    expect(nearness(200)).toBe(0);
    expect(nearness(NEAR_FULL_PX)).toBe(1);
    expect(nearness(0)).toBe(1);
  });

  it("rises linearly in between", () => {
    expect(nearness((NEAR_FAR_PX + NEAR_FULL_PX) / 2)).toBeCloseTo(0.5, 5);
    expect(nearness(60)).toBeLessThan(nearness(40));
  });
});
