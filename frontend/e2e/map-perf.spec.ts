import { expect, test, type Page } from "@playwright/test";
import { mockBackend } from "./fixtures/publicMapBackend";
import { replayTiles } from "./fixtures/tileReplay";

/**
 * Performance gate for /map (option 50 of the map maturity plan, 2026-12-28).
 * CI draws in software WebGL, so these are budgets for THAT machine, set with
 * room above what it measured; a real phone is faster. They catch the step
 * changes: a heavy module in the start path, the particles back in the light
 * tier, a frame that does far more work, a busy main thread at rest.
 * Measured values print as annotations, so a slow creep shows in the report.
 */
const BUDGET = {
  /** JavaScript fetched until the map listens for taps (uncompressed). */
  startScriptKb: 3300, // 2869 KB measured 2026-12-28
  /** Navigation start until the map is ready. */
  readyMs: 8000, // 1.2 s locally (software WebGL)
  /** Median frame gap with the wind as arrows (the light tier). */
  arrowFrameMs: 120, // 16–18 ms measured
  /** Long tasks over 5 s of a map at rest (total time beyond 50 ms each). */
  idleBlockingMs: 300, // 0 ms measured
};

const START = Date.parse("2026-07-01T10:00:00Z");
const HOURS = Array.from({ length: 30 }, (_, index) => new Date(START + index * 3_600_000).toISOString());

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "budgets are for Chromium");
  test.slow();
});

async function open(page: Page, query: string) {
  await page.addInitScript(() => {
    const store = window as unknown as { __swdLongTasks: number };
    store.__swdLongTasks = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) store.__swdLongTasks += Math.max(0, entry.duration - 50);
    }).observe({ type: "longtask", buffered: true });
  });
  await page.clock.setFixedTime(START);
  await replayTiles(page);
  await mockBackend(page, undefined, true, { validTimes: HOURS });
  await page.goto(`/map?${query}`);
  await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1, { timeout: 30_000 });
}

function note(name: string, value: number, budget: number, unit: string) {
  test.info().annotations.push({ type: "perf", description: `${name}: ${Math.round(value)} ${unit} (budget ${budget})` });
  console.log(`perf ${name}: ${Math.round(value)} ${unit} (budget ${budget})`);
}

test("the map starts within its script and time budget", async ({ page }) => {
  // Every script the page fetched until the map is ready, at its full size
  // (vite preview serves them uncompressed).
  const sizes: Promise<number>[] = [];
  let counting = true;
  page.on("response", (response) => {
    if (counting && response.request().resourceType() === "script") sizes.push(response.body().then((body) => body.length, () => 0));
  });
  await open(page, "mode=spots&lat=54&lon=10&z=7");
  counting = false;
  const scriptKb = (await Promise.all(sizes)).reduce((sum, size) => sum + size, 0) / 1024;
  const readyMs = await page.evaluate(() => performance.now());
  note("start scripts", scriptKb, BUDGET.startScriptKb, "KB");
  note("ready", readyMs, BUDGET.readyMs, "ms");
  expect(scriptKb).toBeLessThan(BUDGET.startScriptKb);
  expect(readyMs).toBeLessThan(BUDGET.readyMs);
});

test("the wind keeps its frame budget (arrows without a GPU)", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=10&z=7");
  // Without a GPU (CI) the map takes its light tier: the wind as arrows.
  await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-layers", /arrows|particles/);
  await page.waitForTimeout(1000);
  const median = await page.evaluate(async () => {
    const map = (window as unknown as { __swdMap?: { triggerRepaint(): void; on(type: string, fn: () => void): void } }).__swdMap;
    const gaps: number[] = [];
    let last = 0;
    const end = performance.now() + 3000;
    await new Promise<void>((done) => {
      const frame = (now: number) => {
        if (last) gaps.push(now - last);
        last = now;
        map?.triggerRepaint();
        if (now < end) requestAnimationFrame(frame); else done();
      };
      requestAnimationFrame(frame);
    });
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)] ?? Infinity;
  });
  note("arrow frame", median, BUDGET.arrowFrameMs, "ms");
  expect(median).toBeLessThan(BUDGET.arrowFrameMs);
});

test("a map at rest leaves the main thread free", async ({ page }) => {
  await open(page, "mode=spots&lat=54&lon=10&z=7");
  await page.waitForTimeout(2000);
  const before = await page.evaluate(() => (window as unknown as { __swdLongTasks: number }).__swdLongTasks);
  await page.waitForTimeout(5000);
  const after = await page.evaluate(() => (window as unknown as { __swdLongTasks: number }).__swdLongTasks);
  note("idle blocking", after - before, BUDGET.idleBlockingMs, "ms");
  expect(after - before).toBeLessThan(BUDGET.idleBlockingMs);
});

test("after a minute without input the streaks rest, input wakes them (option 11)", async ({ page }) => {
  await page.clock.install({ time: START });
  await page.addInitScript(() => { (window as unknown as { __swdFullTier: boolean }).__swdFullTier = true; });
  await replayTiles(page);
  await mockBackend(page, undefined, true, { validTimes: HOURS });
  await page.goto("/map?mode=wind&lat=54&lon=10&z=7");
  const ground = page.locator(".swd-pm-ground[data-map-ready]");
  await expect(ground).toHaveCount(1, { timeout: 30_000 });
  await expect(ground).not.toHaveAttribute("data-idle", "true");
  await page.clock.fastForward(61_000);
  await expect(ground).toHaveAttribute("data-idle", "true");
  await page.mouse.move(400, 300);
  await page.mouse.move(420, 310);
  await expect(ground).not.toHaveAttribute("data-idle", "true");
});

test("out of sight the streaks draw no frames (option 11)", async ({ page }) => {
  await page.addInitScript(() => {
    const probe = window as unknown as { __swdFullTier: boolean; __swdMapTest: boolean };
    probe.__swdFullTier = true;
    probe.__swdMapTest = true;
  });
  await open(page, "mode=wind&lat=54&lon=10&z=7");
  await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-layers", /particles/);
  const frames = () => page.evaluate(() => new Promise<number>((done) => {
    const map = (window as unknown as { __swdMap: { on(type: string, fn: () => void): void; off(type: string, fn: () => void): void } }).__swdMap;
    let count = 0;
    const onRender = () => { count += 1; };
    map.on("render", onRender);
    window.setTimeout(() => { map.off("render", onRender); done(count); }, 1500);
  }));
  await page.waitForTimeout(1500);
  const shown = await frames();
  // Moved out of the viewport, as a map in a page scrolled away.
  await page.locator(".swd-pm-ground").evaluate((element) => { element.style.transform = "translateY(300vh)"; });
  await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-offscreen", "true");
  await page.waitForTimeout(500);
  const hidden = await frames();
  note("frames out of sight (1.5 s)", hidden, 1, `frames (${shown} on screen)`);
  expect(shown).toBeGreaterThan(2);
  expect(hidden).toBeLessThanOrEqual(1);
});

test("panning the wind keeps script work per frame under 50 ms (option 14)", async ({ page }) => {
  await page.addInitScript(() => {
    const store = window as unknown as { __swdLoaf: number[] };
    store.__swdLoaf = [];
    try {
      new PerformanceObserver((list) => {
        // The script share of each long animation frame: the work this code does,
        // not the software renderer's drawing on CI.
        for (const entry of list.getEntries() as unknown as Array<{ scripts?: Array<{ duration: number }> }>) {
          store.__swdLoaf.push((entry.scripts ?? []).reduce((sum, script) => sum + script.duration, 0));
        }
      }).observe({ type: "long-animation-frame", buffered: false });
    } catch { /* not supported */ }
  });
  await open(page, "mode=wind&lat=54&lon=10&z=7");
  // Panning, not booting: wait for the complete first view (and the boot
  // picture's handover), else the first tiles' work lands in the pan frames.
  await page.waitForFunction(() => (window as unknown as { __swdStart?: Record<string, number> }).__swdStart?.["swd:map-ground"], null, { timeout: 60_000 });
  await expect(page.locator("#swd-map-poster")).toHaveCount(0, { timeout: 10_000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { (window as unknown as { __swdLoaf: number[] }).__swdLoaf = []; });
  for (const [dx, dy] of [[260, 0], [0, 180], [-260, 0], [0, -180], [200, 120]]) {
    await page.mouse.move(480, 300);
    await page.mouse.down();
    await page.mouse.move(480 + dx / 2, 300 + dy / 2, { steps: 8 });
    await page.mouse.move(480 + dx, 300 + dy, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(600);
  }
  const worst = await page.evaluate(() => Math.max(0, ...(window as unknown as { __swdLoaf: number[] }).__swdLoaf));
  note("worst script per long frame while panning", worst, 50, "ms");
  expect(worst).toBeLessThan(50);
});
