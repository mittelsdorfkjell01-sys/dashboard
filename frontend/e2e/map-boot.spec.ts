import { expect, test, type Page } from "@playwright/test";
import { mockBackend } from "./fixtures/publicMapBackend";
import { replayTiles } from "./fixtures/tileReplay";

/**
 * The boot picture of /map (2026-12-31, "Handy kalt unter 1 Sekunde"):
 * app.html paints the satellite tiles of the start view before the app, the
 * map takes over beneath it (public-map/mapPoster.ts). Measured the way the
 * landing photo was: 4× CPU and 150 ms per request. The live target is
 * < 1 s (docs/map-performance.md#startbild-handy-kalt-unter-1-s); the budget here is CI's.
 */
const POSTER_BUDGET_MS = 3000;
type Probe = { __swdStart?: Record<string, number>; __swdMap?: { getCenter(): { lng: number; lat: number }; getZoom(): number } };

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "throttling needs Chromium's DevTools protocol");
  test.slow();
});

async function boot(page: Page, query = "", { throttle = true, routes }: { throttle?: boolean; routes?: () => Promise<void> } = {}) {
  await page.addInitScript(() => { (window as unknown as { __swdMapTest: boolean }).__swdMapTest = true; });
  await replayTiles(page);
  await mockBackend(page);
  // Registered last, so they run first (Playwright tries the newest route first).
  await routes?.();
  if (throttle) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: -1, uploadThroughput: -1 });
  }
  await page.goto(`/map${query}`);
}

const mark = (page: Page, name: string) => page.waitForFunction((key) => (window as unknown as Probe).__swdStart?.[key], name, { timeout: 60_000 }).then((h) => h.jsonValue() as Promise<number>);

for (const phone of [false, true]) test(`the satellite picture stands before the app and the map takes over without moving${phone ? " (phone)" : ""}`, async ({ browser }) => {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {});
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await boot(page);
  const poster = await mark(page, "swd:map-poster");
  test.info().annotations.push({ type: "perf", description: `boot picture ${Math.round(poster)} ms` });
  console.log(`perf boot picture ${Math.round(poster)} ms`);
  expect(poster).toBeLessThan(POSTER_BUDGET_MS);
  const camera = await page.evaluate(() => (window as unknown as { __SWD_MAP_POSTER__?: { camera: { center: [number, number]; zoom: number } } }).__SWD_MAP_POSTER__?.camera);
  expect(camera).toBeTruthy();
  // The map draws its own first view, then the picture goes.
  await mark(page, "swd:map-ground");
  await expect(page.locator("#swd-map-poster")).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator("html")).not.toHaveClass(/swd-map-boot/);
  // No jump once the spots are in: the map stays on the picture's view.
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button").first()).toBeAttached({ timeout: 30_000 });
  const view = await page.evaluate(() => { const map = (window as unknown as Probe).__swdMap!; const c = map.getCenter(); return { center: [c.lng, c.lat], zoom: map.getZoom() }; });
  expect(view.center[0]).toBeCloseTo(camera!.center[0], 4);
  expect(view.center[1]).toBeCloseTo(camera!.center[1], 4);
  expect(view.zoom).toBeCloseTo(camera!.zoom, 3);
  expect(new URL(page.url()).searchParams.has("lat")).toBe(false);
  expect(errors).toEqual([]);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});

test("a shared camera gets its own picture at its own place", async ({ page }) => {
  await boot(page, "?mode=wind&lat=54&lon=10&z=7", { throttle: false });
  await mark(page, "swd:map-poster");
  const camera = await page.evaluate(() => (window as unknown as { __SWD_MAP_POSTER__?: { camera: { center: [number, number]; zoom: number } } }).__SWD_MAP_POSTER__?.camera);
  expect(camera).toEqual({ center: [10, 54], zoom: 6 });
});

for (const query of ["?ground=seafloor", "?globe=1", "?ground=seafloor&pitch=40", "?lat=36&lon=-5.6&z=16"]) {
  test(`no picture where it could not match: ${query}`, async ({ page }) => {
    await boot(page, query, { throttle: false });
    await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1, { timeout: 30_000 });
    expect(await page.evaluate(() => (window as unknown as Probe).__swdStart?.["swd:map-poster"])).toBeUndefined();
    await expect(page.locator("#swd-map-poster")).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveClass(/swd-map-boot/);
  });
}

test("moving the map before its first view is complete takes the picture away", async ({ page }) => {
  // The map's own copy of each tile waits: the picture got the first one.
  const seen = new Set<string>();
  await boot(page, "", {
    throttle: false,
    routes: () => page.route(/^https:\/\/server\.arcgisonline\.com\//, async (route) => {
      const url = route.request().url();
      if (seen.has(url)) await new Promise((resolve) => setTimeout(resolve, 6000));
      seen.add(url);
      await route.fallback();
    }),
  });
  await mark(page, "swd:map-poster");
  await page.waitForFunction(() => (window as unknown as Probe).__swdMap, null, { timeout: 30_000 });
  const before = await page.evaluate(() => (window as unknown as Probe).__swdStart?.["swd:map-ground"]);
  test.skip(before !== undefined, "the map was complete before the move; nothing to show");
  const box = (await page.locator(".swd-pm-ground").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator("#swd-map-poster")).toHaveCount(0, { timeout: 2000 });
  await expect(page.locator("html")).not.toHaveClass(/swd-map-boot/);
  await page.unrouteAll({ behavior: "ignoreErrors" });
});
