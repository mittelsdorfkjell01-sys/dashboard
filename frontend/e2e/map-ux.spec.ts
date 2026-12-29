import { expect, test, type Page } from "@playwright/test";
import { mockBackend, spots, SPOTS_DRAWN } from "./fixtures/publicMapBackend";

/**
 * Handling and access on /map (map maturity plan, options 34–41,
 * 2026-12-29): hit areas, flights, the link as memory, response to input,
 * the keyboard, the screen reader and motion that can be stopped.
 */
const START = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const HOURS = Array.from({ length: 30 }, (_, index) => new Date(START + index * 3_600_000).toISOString());

type ProbeMap = {
  project(lngLat: [number, number]): { x: number; y: number };
  getZoom(): number; getPitch(): number; getBearing(): number;
  isMoving(): boolean;
  jumpTo(options: Record<string, unknown>): void;
  fire(type: string): void;
};

/** Spot C sits 40 px east of Spot A at shared zoom 12 (canvas 11): close, but two marks. */
const SPOT_C = { ...spots[0], id: "00000000-0000-4000-8000-000000000003", slug: "spot-c", name: "Spot C", location: { lat: 54, lon: 10.0137 } };

async function open(page: Page, query: string, { extraSpot = false } = {}) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => { (window as unknown as { __swdMapTest: boolean }).__swdMapTest = true; });
  await mockBackend(page, undefined, true, { validTimes: HOURS });
  if (extraSpot) {
    await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/spots(\?.*)?$/, (route) => route.fulfill({ json: [...spots, SPOT_C] }));
  }
  await page.goto(`/map?${query}`);
  await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1, { timeout: 30_000 });
  return errors;
}

const onScreen = (page: Page, lngLat: [number, number]) => page.evaluate((at) => (window as unknown as { __swdMap: ProbeMap }).__swdMap.project(at), lngLat);
const camera = (page: Page) => page.evaluate(() => {
  const map = (window as unknown as { __swdMap: ProbeMap }).__swdMap;
  return { zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), moving: map.isMoving() };
});

async function groundOrigin(page: Page) {
  const box = (await page.locator(".swd-pm-ground").boundingBox())!;
  return { x: box.x, y: box.y };
}

test.beforeEach(() => test.slow());

test("a tap 3 mm beside a spot picks it; between two spots the nearer wins (option 34)", async ({ page }) => {
  for (const [towardC, expected] of [[11, "Spot A"], [16, "Spot A"], [24, "Spot C"]] as const) {
    await open(page, "mode=spots&lat=54&lon=10.007&z=12", { extraSpot: true });
    const list = page.getByRole("group", { name: "Spots auf der Karte" });
    await expect(list.getByRole("button", { name: "Spot C" })).toHaveCount(1, SPOTS_DRAWN);
    const origin = await groundOrigin(page);
    const a = await onScreen(page, [10, 54]);
    const c = await onScreen(page, [10.0137, 54]);
    expect(c.x - a.x).toBeGreaterThan(35);
    // 3 mm ≈ 11 CSS px; 16 / 24 px along the line from A to C (40 px apart).
    const step = towardC / Math.hypot(c.x - a.x, c.y - a.y);
    await page.mouse.click(origin.x + a.x + (c.x - a.x) * step, origin.y + a.y + (c.y - a.y) * step);
    await expect(page.getByRole("link", { name: `Zum Spot ${expected}` })).toBeVisible();
  }
});

test("a hand on the map stops a flight at once (option 35)", async ({ page }) => {
  await open(page, "mode=spots&lat=54&lon=10&z=7");
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  const origin = await groundOrigin(page);
  const a = await onScreen(page, [10, 54]);
  const before = (await camera(page)).zoom;
  await page.mouse.click(origin.x + a.x, origin.y + a.y);
  await expect.poll(async () => (await camera(page)).moving).toBe(true);
  await page.waitForTimeout(250);
  // A drag mid-flight.
  await page.mouse.move(origin.x + 200, origin.y + 200);
  await page.mouse.down();
  await page.mouse.move(origin.x + 260, origin.y + 230, { steps: 6 });
  await page.mouse.up();
  const stopped = (await camera(page)).zoom;
  await page.waitForTimeout(2500);
  const after = await camera(page);
  // The flight would have ended at 11.5 (canvas zoom of 12.5); it stays where the hand stopped it.
  expect(after.zoom).toBeLessThan(11);
  expect(Math.abs(after.zoom - stopped)).toBeLessThan(0.3);
  expect(after.zoom).toBeGreaterThanOrEqual(before - 0.01);
});

test("the link keeps ground, depths, globe, tilt, turn and the chosen spot over reload and back (option 36)", async ({ page }) => {
  await open(page, "mode=spots&lat=54&lon=10&z=9");
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.getByRole("radiogroup", { name: "Grundkarte" }).getByRole("radio", { name: "Karte", exact: true }).click();
  await expect(page.locator("main.swd-pm")).toHaveClass(/is-ground-seafloor/);
  await page.getByRole("checkbox", { name: "Wassertiefen" }).check({ force: true });
  await page.keyboard.press("Escape");
  // Tilt and turn, as a right-drag would leave them.
  await page.evaluate(() => {
    const map = (window as unknown as { __swdMap: ProbeMap }).__swdMap;
    map.jumpTo({ pitch: 40, bearing: 30 });
    map.fire("moveend");
  });
  // The keyboard list of the spots (visually hidden): focus and Enter.
  await page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "Zum Spot Spot A" })).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.get("spot")).toBe(spots[0].id);
  const url = new URL(page.url());
  expect(url.searchParams.get("ground")).toBe("seafloor");
  expect(url.searchParams.get("depths")).toBe("1");

  const check = async () => {
    await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1, { timeout: 30_000 });
    await expect(page.locator("main.swd-pm")).toHaveClass(/is-ground-seafloor/);
    await expect(page.getByRole("link", { name: "Zum Spot Spot A" })).toBeVisible(SPOTS_DRAWN);
    await page.getByRole("button", { name: "Ebenen" }).click();
    await expect(page.getByRole("checkbox", { name: "Wassertiefen" })).toBeChecked();
    await page.keyboard.press("Escape");
    const view = await camera(page);
    expect(view.pitch).toBeGreaterThan(5);
  };
  await page.reload();
  await check();
  // Away to the spot page and back.
  await page.getByRole("link", { name: "Zum Spot Spot A" }).click();
  await expect(page).not.toHaveURL(/\/map/);
  await page.goBack();
  await check();
});

test("taps, the clock and the ground answer within 100 ms of script work (option 37)", async ({ page }) => {
  await page.addInitScript(() => {
    const store = window as unknown as { __swdEvents: Array<{ name: string; delay: number; processing: number; presentation: number }> };
    store.__swdEvents = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        store.__swdEvents.push({
          name: entry.name,
          delay: entry.processingStart - entry.startTime,
          processing: entry.processingEnd - entry.processingStart,
          presentation: entry.startTime + entry.duration - entry.processingEnd,
        });
      }
    }).observe({ type: "event", durationThreshold: 16, buffered: false } as PerformanceObserverInit);
  });
  await open(page, "mode=spots&lat=54&lon=10&z=7");
  await page.getByRole("button", { name: "Wind", exact: true }).click();
  await page.getByRole("slider", { name: /Stunde/ }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.getByRole("radiogroup", { name: "Grundkarte" }).getByRole("radio", { name: "Karte", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Spots", exact: true }).click();
  await page.waitForTimeout(500);
  const events = await page.evaluate(() => (window as unknown as { __swdEvents: Array<{ name: string; delay: number; processing: number; presentation: number }> }).__swdEvents);
  const worst = events.reduce((most, event) => Math.max(most, event.processing), 0);
  for (const event of events) console.log(`inp ${event.name}: delay ${Math.round(event.delay)} · processing ${Math.round(event.processing)} · presentation ${Math.round(event.presentation)} ms`);
  test.info().annotations.push({ type: "perf", description: `worst handler work: ${Math.round(worst)} ms over ${events.length} slow events` });
  expect(worst).toBeLessThan(100);
});

test("keyboard only: find a spot, pick an hour, switch the ground, leave — no trap (option 39)", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=10&z=7");
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  const focused = () => page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    return element ? (element.getAttribute("aria-label") ?? element.textContent ?? element.tagName).trim().slice(0, 40) : "";
  });
  const tabTo = async (name: RegExp, limit = 40) => {
    for (let step = 0; step < limit; step += 1) {
      await page.keyboard.press("Tab");
      if (name.test(await focused())) return;
    }
    throw new Error(`no ${name} within ${limit} tabs (last: ${await focused()})`);
  };
  // Find a spot through the search.
  await tabTo(/Jetzt suchen/);
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog", { name: "Suche" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("combobox")).toBeFocused();
  await page.keyboard.type("Spot A");
  await expect(panel.getByRole("option", { name: /Spot A/ }).first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  await expect.poll(() => new URL(page.url()).searchParams.get("spot")).toBe(spots[0].id);
  // Pick the next hour on the clock.
  await tabTo(/Stunde/);
  const slider = page.getByRole("slider", { name: /Stunde/ });
  const before = Number(await slider.getAttribute("aria-valuenow"));
  await page.keyboard.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuenow", String(before + 1));
  // Switch the ground under Ebenen, and close it again.
  await tabTo(/^Ebenen$/);
  await page.keyboard.press("Enter");
  // A keyboard open moves focus into the field, onto the chosen ground.
  await expect(page.getByRole("radio", { name: "Satellit" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Karte" })).toBeFocused();
  await expect(page.locator("main.swd-pm")).toHaveClass(/is-ground-seafloor/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Ebenen" })).toBeFocused();
  // No trap: Tab keeps moving through the page and reaches the way out.
  const seen = new Set<string>();
  for (let step = 0; step < 30; step += 1) {
    await page.keyboard.press("Tab");
    seen.add(await focused());
  }
  expect(seen.size).toBeGreaterThan(4);
  await tabTo(/^Zurück$/);
  await page.keyboard.press("Enter");
  await expect(page).not.toHaveURL(/\/map/);
});

test("the screen reader hears map, hour and the value at the chosen place (option 40)", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=10&z=7");
  // After open(): the last route wins, and mockBackend has its own forecast.
  await page.route(/\/spots\/[^/]+\/forecast(\?.*)?$/, (route) => route.fulfill({
    json: {
      spot_id: spots[0].id, model: "icon-eu", generated_at: HOURS[0], timezone: "UTC",
      days: [{ date: HOURS[0].slice(0, 10), local_date: HOURS[0].slice(0, 10), confidence: "hoch", detail: "hourly", summary: { wind_avg: 18, wind_max: 18, gust_max: 24, air_min: 15, air_max: 15, swell_max: 0.5 }, hours: HOURS.map((time) => ({ time, wind: 18, gust: 24, dir: 270, air: 15, swell: 0.5, period: 7, swell_dir: 280, waves: { total_wave: { significant_height_m: 0.5 } }, precip: 0, sst: 14 })) }],
    },
  }));
  const said = page.getByTestId("map-announcement");
  await expect(said).toHaveText(/^Windkarte, /);
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  await page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" }).focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText(/^Windkarte, .+, 18 Knoten am Spot Spot A$/);
  await expect(said).toHaveAttribute("aria-live", "polite");
});

test("moving streaks can be stopped: still arrows, said so (option 41)", async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { __swdFullTier: boolean }).__swdFullTier = true; });
  await open(page, "mode=wind&lat=54&lon=10&z=7");
  const ground = page.locator(".swd-pm-ground");
  await expect(ground).toHaveAttribute("data-layers", /particles/);
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.getByRole("button", { name: "Stehende Pfeile" }).click();
  await expect(ground).toHaveAttribute("data-layers", /arrows/);
  await expect(ground).not.toHaveAttribute("data-layers", /particles/);
});

test.describe("with reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("the wind starts as still arrows (option 41)", async ({ page }) => {
    await open(page, "mode=wind&lat=54&lon=10&z=7");
    await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-layers", /arrows/);
    await expect(page.locator(".swd-pm-ground")).not.toHaveAttribute("data-layers", /particles/);
  });
});
