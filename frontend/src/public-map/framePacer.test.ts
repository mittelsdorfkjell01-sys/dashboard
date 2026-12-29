import { describe, expect, it } from "vitest";
import { DENSITY_AT_LEVEL, FramePacer, LoadGovernor, MAX_DIVISOR } from "./framePacer";

const VSYNC = 1000 / 60;

/**
 * A device that needs `capacity` ms per streak frame (`cost` of it on the
 * main thread) runs the pacer for `ms`: each frame lands on the next vsync
 * after both the wait and the work are done.
 */
function device(pacer: FramePacer, start: number, ms: number, capacity: number, cost = 2): number {
  let now = start;
  while (now < start + ms) {
    const wanted = (pacer.wait + 1) * VSYNC;
    now += Math.ceil(Math.max(wanted, capacity) / VSYNC - 1e-9) * VSYNC;
    pacer.drawn(now, cost);
  }
  return now;
}

describe("FramePacer", () => {
  it("stays at every frame while the device keeps up", () => {
    const pacer = new FramePacer();
    device(pacer, 0, 5000, 10);
    expect(pacer.divisor).toBe(1);
    expect(pacer.wait).toBe(0);
  });

  it("drops to a steady 30 fps when 60 does not hold, never in between", () => {
    const pacer = new FramePacer();
    device(pacer, 0, 5000, 22, 12);
    expect(pacer.divisor).toBe(2);
    expect(pacer.wait).toBe(1);
  });

  it("goes no slower than every fourth frame", () => {
    const pacer = new FramePacer();
    device(pacer, 0, 8000, 120, 60);
    expect(pacer.divisor).toBe(MAX_DIVISOR);
  });

  it("returns to 60 fps once the device keeps up again", () => {
    const pacer = new FramePacer();
    const now = device(pacer, 0, 3000, 22, 12);
    expect(pacer.divisor).toBe(2);
    device(pacer, now, 8000, 10, 1);
    expect(pacer.divisor).toBe(1);
  });

  it("waits longer before retrying a faster rate that did not hold", () => {
    const pacer = new FramePacer();
    // Cheap on the main thread but slow on the GPU: every try at 60 fails.
    let now = device(pacer, 0, 2000, 22, 1);
    expect(pacer.divisor).toBe(2);
    let changes = 0, before = pacer.divisor;
    const until = now + 30_000;
    while (now < until) {
      now = device(pacer, now, 100, 22, 1);
      if (pacer.divisor !== before) { changes += 1; before = pacer.divisor; }
    }
    // Without the back-off it would flip every ~4 s (≈ 15 changes in 30 s).
    expect(changes).toBeLessThanOrEqual(6);
    expect(pacer.divisor).toBe(2);
  });

  it("caps a 120 Hz screen at ~60 fps", () => {
    const pacer = new FramePacer();
    for (let i = 0; i < 50; i += 1) pacer.noteFrameGap(8.33);
    expect(pacer.base).toBe(2);
    expect(pacer.wait).toBe(1);
  });

  it("ignores stalls when estimating the refresh rate", () => {
    const pacer = new FramePacer();
    pacer.noteFrameGap(16.7);
    pacer.noteFrameGap(400);
    pacer.noteFrameGap(2);
    expect(pacer.vsync).toBeCloseTo(16.7, 0);
  });
});

describe("idle (option 11)", () => {
  it("halves the rate after idling and comes straight back on input", () => {
    const pacer = new FramePacer();
    device(pacer, 0, 2000, 5);
    expect(pacer.wait).toBe(0);
    pacer.setIdle(true);
    expect(pacer.wait).toBe(1);
    device(pacer, 2000, 5000, 5);
    expect(pacer.wait).toBe(1);
    pacer.setIdle(false);
    expect(pacer.wait).toBe(0);
  });
});

describe("LoadGovernor (option 10)", () => {
  it("steps down density after two strained seconds, then the field, and back after quiet", () => {
    const governor = new LoadGovernor();
    let now = 0;
    const run = (ms: number, strained: boolean) => { for (const end = now + ms; now < end; now += 33) governor.update(now, strained); };
    run(1900, true);
    expect(governor.level).toBe(0);
    run(200, true);
    expect(governor.level).toBe(1);
    run(10_000, true);
    expect(governor.level).toBe(DENSITY_AT_LEVEL.length - 1);
    run(9_000, false);
    expect(governor.level).toBe(DENSITY_AT_LEVEL.length - 1);
    run(1_100, false);
    expect(governor.level).toBe(DENSITY_AT_LEVEL.length - 2);
  });

  it("never thins below half the streaks", () => {
    expect(Math.min(...DENSITY_AT_LEVEL)).toBe(0.5);
  });
});
