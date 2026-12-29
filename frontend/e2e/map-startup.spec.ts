import { expect, test, type Page } from "@playwright/test";
import { mockBackend } from "./fixtures/publicMapBackend";
import { replayTiles } from "./fixtures/tileReplay";

/**
 * Start budget of /map (option 12, 2026-12-29): the three marks the map sets
 * (public-map/startMarks.ts) — ground on screen, spots drawn, first weather
 * frame — cold and warm, on a desktop and an emulated phone (4× slower CPU,
 * Slow-4G network for the page's own files; the recorded tiles are answered
 * by the test, so they are not throttled). docs/map-performance.md#startbudget
 * holds the targets and what was measured live. The budgets here are for CI's
 * software WebGL and catch step changes, not the live targets.
 */
const BUDGET = {
  // CI measured 2026-12-29: ground 5.4–6.7 s, spots ≤ 1.2 s, weather ≤ 4.2 s.
  desktop: { ground: 10000, spots: 6000, weather: 8000 },
  // Generous: 4× CPU throttling next to other test workers swings a lot.
  phone: { ground: 30000, spots: 25000, weather: 30000 },
};
// Hours around the real now: a fake clock would also stand in for
// performance.now() and carry on across the warm reload.
const FIRST_HOUR = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 2 * 3_600_000;
const HOURS = Array.from({ length: 30 }, (_, index) => new Date(FIRST_HOUR + index * 3_600_000).toISOString());
type Marks = { ground: number; spots: number; weather: number };

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "throttling needs Chromium's DevTools protocol");
  test.slow();
});

async function readMarks(page: Page): Promise<Marks> {
  const marks = await page.waitForFunction(() => {
    const store = (window as unknown as { __swdStart?: Record<string, number> }).__swdStart ?? {};
    const at = (name: string) => store[name];
    const ground = at("swd:map-ground"), spots = at("swd:map-spots"), weather = at("swd:map-weather");
    return ground !== undefined && spots !== undefined && weather !== undefined ? { ground, spots, weather } : null;
  }, null, { timeout: 90_000 });
  return marks.jsonValue() as Promise<Marks>;
}

for (const device of ["desktop", "phone"] as const) {
  test(`start marks on ${device}, cold and warm`, async ({ page, context }) => {
    await replayTiles(page);
    await mockBackend(page, undefined, true, { validTimes: HOURS });
    if (device === "phone") {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await cdp.send("Network.enable");
      // DevTools' Slow 4G: 150 ms, 1.6 Mbit/s down, 750 kbit/s up.
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 94_000 });
    }
    const results: Record<string, Marks> = {};
    for (const run of ["cold", "warm"] as const) {
      await page.goto("/map?mode=wind&lat=54&lon=10&z=7");
      results[run] = await readMarks(page);
    }
    for (const [run, marks] of Object.entries(results)) {
      const line = `${device} ${run}: ground ${Math.round(marks.ground)} ms · spots ${Math.round(marks.spots)} ms · weather ${Math.round(marks.weather)} ms`;
      test.info().annotations.push({ type: "perf", description: line });
      console.log(`perf start ${line}`);
    }
    const budget = BUDGET[device];
    expect(results.cold.ground).toBeLessThan(budget.ground);
    expect(results.cold.spots).toBeLessThan(budget.spots);
    expect(results.cold.weather).toBeLessThan(budget.weather);
  });
}
