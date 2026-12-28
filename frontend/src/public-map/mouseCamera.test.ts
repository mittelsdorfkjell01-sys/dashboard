import { describe, expect, it } from "vitest";
import { axisShare, MOUSE_CAMERA, tiltFactor } from "./mouseCamera";
import { MAX_PITCH } from "./mapStyle";

describe("mouse camera (2026-12-28, the user's setting)", () => {
  it("keeps the other axis still within the lock and moves it in full past it", () => {
    // 20 px of drift over 400 px sideways: no tilt at all.
    expect(axisShare(400, 20)).toBe(0);
    // Just under the lock angle (32°): still nothing.
    expect(axisShare(100, Math.tan((31 * Math.PI) / 180) * 100)).toBe(0);
    // A clear diagonal (50°): both axes in full.
    expect(axisShare(100, Math.tan((50 * Math.PI) / 180) * 100)).toBe(1);
    // In between it blends.
    const mid = axisShare(100, Math.tan((40 * Math.PI) / 180) * 100);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
  });

  it("starts gently out of the flat view and slows before the top", () => {
    expect(tiltFactor(0, 80)).toBeCloseTo(0.35, 5);
    expect(tiltFactor(MOUSE_CAMERA.startDeg, 80)).toBe(1);
    expect(tiltFactor(40, 80)).toBe(1);
    expect(tiltFactor(70, 80)).toBeLessThan(1);
    expect(tiltFactor(80, 80)).toBeCloseTo(1 - MOUSE_CAMERA.brakeStrength * 0.92, 5);
  });

  it("stops the tilt before MapLibre shows sky (68.75°, measured 2026-12-28)", () => {
    expect(MAX_PITCH).toBeLessThan(68.75);
  });

  it("takes about 200 px of straight pull from flat to the top (66.5°)", () => {
    let pitch = 0, px = 0;
    while (pitch < MAX_PITCH - 0.5 && px < 2000) { pitch = Math.min(MAX_PITCH, pitch + MOUSE_CAMERA.tiltDegPerPx * tiltFactor(pitch, MAX_PITCH)); px++; }
    expect(px).toBeGreaterThan(160);
    expect(px).toBeLessThan(260);
  });
});
