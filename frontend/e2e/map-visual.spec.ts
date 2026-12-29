import { expect, test, type Page } from "@playwright/test";
import { mockBackend } from "./fixtures/publicMapBackend";
import { replayTiles, seedRandom } from "./fixtures/tileReplay";

/**
 * Screenshots of /map (option 47 of the map maturity plan, 2026-12-28):
 * Kartenart × Theme × Modus at a coast view, and three zooms of the default.
 * Third-party tiles are replayed (fixtures/tileReplay), the backend is mocked
 * and the particles start from a fixed seed. They still move between runs, so
 * a few percent of pixels may differ; a changed colour (water, land, wind)
 * changes far more and fails.
 *
 * The reference images are made on CI's own machine (Linux, no GPU) by the
 * "Map visual baselines" workflow and checked in from its artefact; on CI a
 * missing one fails (docs/map-release-checklist.md).
 */
// A fixed "now", so the time slider and the field hour read the same every run.
const START = Date.parse("2026-07-01T10:00:00Z");
const HOURS = Array.from({ length: 30 }, (_, index) => new Date(START + index * 3_600_000).toISOString());

test.describe.configure({ mode: "serial" });
// Small enough to keep the recorded tiles and the pictures light in the repo.
test.use({ viewport: { width: 960, height: 600 } });

async function settle(page: Page) {
  await page.waitForFunction(() => {
    const map = (window as unknown as { __swdMap?: { loaded(): boolean; areTilesLoaded(): boolean } }).__swdMap;
    return Boolean(map && map.loaded() && map.areTilesLoaded());
  }, null, { timeout: 60_000 });
  // Long enough for the streaks to grow their full tails.
  await page.waitForTimeout(4000);
  // Stops every timer and animation frame: MapLibre stops drawing and the
  // particles hold the frame on screen.
  // Under load the page clock can pass the read time before the pause lands
  // ("Cannot fast-forward to the past"): read again and retry.
  for (let attempt = 0; ; attempt += 1) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + 5_000);
      break;
    } catch (error) {
      if (attempt >= 2 || !String(error).includes("past")) throw error;
    }
  }
  await page.waitForTimeout(300);
}

async function show(page: Page, query: string, { dark = false, ground = "Satellit" as "Satellit" | "Karte" } = {}) {
  // A fake clock that runs from START; settle() stops it, so the last frame holds still.
  await page.clock.install({ time: START });
  await seedRandom(page);
  if (process.env.E2E_RECORD_TILES === "1") page.on("request", (request) => { if (!/127\.0\.0\.1|localhost/.test(request.url())) console.log("external:", request.url()); });
  await replayTiles(page);
  await page.addInitScript((theme) => {
    window.localStorage.setItem("sw-theme", theme);
    (window as unknown as { __swdMapTest: boolean }).__swdMapTest = true;
    // The full map, also on CI without a GPU (particles, houses).
    (window as unknown as { __swdFullTier: boolean }).__swdFullTier = true;
  }, dark ? "dark" : "light");
  await mockBackend(page, undefined, true, { withWaves: true, validTimes: HOURS });
  await page.goto(`/map?${query}`);
  await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1);
  if (ground === "Karte") {
    await page.getByRole("button", { name: "Ebenen" }).click();
    await page.getByRole("radiogroup", { name: "Grundkarte" }).getByRole("radio", { name: "Karte" }).click();
    await expect(page.locator("main.swd-pm")).toHaveClass(/is-ground-seafloor/);
    await page.keyboard.press("Escape");
  }
  await settle(page);
}

const SHOT = { maxDiffPixelRatio: 0.04, threshold: 0.25, animations: "disabled" as const };

test.beforeEach(({ browserName }) => {
  test.skip(browserName !== "chromium", "one browser is enough for pictures");
  test.slow();
});

for (const ground of ["Satellit", "Karte"] as const) {
  for (const dark of [false, true]) {
    for (const mode of ["spots", "wind", "waves"] as const) {
      const name = `${ground === "Satellit" ? "satellite" : "seafloor"}-${dark ? "dark" : "light"}-${mode}`;
      test(`picture: ${name}`, async ({ page }) => {
        await show(page, `mode=${mode}&lat=54&lon=10&z=9`, { dark, ground });
        await expect(page).toHaveScreenshot(`${name}.png`, SHOT);
      });
    }
  }
}

for (const zoom of [5, 13] as const) {
  test(`picture: satellite-light-wind-z${zoom}`, async ({ page }) => {
    // Close in, the view sits on the Kiel fjord mouth: the streaks only run over water.
    await show(page, zoom > 9 ? `mode=wind&lat=54.42&lon=10.2&z=${zoom}` : `mode=wind&lat=54&lon=10&z=${zoom}`);
    await expect(page).toHaveScreenshot(`satellite-light-wind-z${zoom}.png`, SHOT);
  });
}
