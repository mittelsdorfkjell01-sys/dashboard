import { expect, test, type Page } from "@playwright/test";
import { mockBackend, SPOTS_DRAWN } from "./fixtures/publicMapBackend";
import { replayTiles } from "./fixtures/tileReplay";

/** The redesigned /map (public-map/): one MapLibre surface, mode switch on
 *  top, a slim spot bar and the scrollable forecast tile at the bottom. */

const SHOTS = process.env.PUBLIC_MAP_SHOTS;
// Field and forecast run from the current hour, so the clock has hours ahead.
const START = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const HOURS = Array.from({ length: 30 }, (_, index) => new Date(START + index * 3_600_000).toISOString());

/** A spot forecast over the same hours, varying so bars and labels differ. */
function forecastFromNow() {
  const byDate = new Map<string, Array<Record<string, unknown>>>();
  HOURS.forEach((time, index) => {
    const date = time.slice(0, 10);
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date)!.push({
      time, wind: 8 + (index % 12), gust: 14 + (index % 12), dir: 250 + index * 3, air: 15,
      swell: 0.4 + (index % 5) / 10, period: 7, swell_dir: 280,
      waves: { total_wave: { significant_height_m: 0.4 + (index % 5) / 10 } }, precip: 0, sst: 14,
    });
  });
  return {
    spot_id: "00000000-0000-4000-8000-000000000001", model: "icon-eu", generated_at: HOURS[0], timezone: "UTC",
    days: [...byDate.entries()].map(([date, hours]) => ({
      date, local_date: date, confidence: "hoch", detail: "hourly",
      summary: { wind_avg: 12, wind_max: 19, gust_max: 25, air_min: 15, air_max: 15, swell_max: 0.8 }, hours,
    })),
  };
}

async function open(page: Page, query: string, withWaves = false, fullTier = false) {
  const errors: string[] = [];
  // CI draws without a GPU, where the map takes its light tier (arrows, no
  // houses; option 7). Specs about particles or houses ask for the full map.
  if (fullTier) await page.addInitScript(() => { (window as unknown as { __swdFullTier: boolean }).__swdFullTier = true; });
  page.on("pageerror", (error) => errors.push(error.message));
  await mockBackend(page, undefined, true, { withWaves, validTimes: HOURS });
  await page.route(/\/spots\/[^/]+\/forecast(\?.*)?$/, (route) => route.fulfill({ json: forecastFromNow() }));
  await page.goto(`/map?${query}`);
  await expect(page.getByRole("group", { name: "Kartenmodus" })).toBeVisible();
  // The map is ready once its style has loaded and it listens for taps.
  await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1);
  return errors;
}

/** Picks a ground under Ebenen and closes the field again. */
async function chooseGround(page: Page, name: "Satellit" | "Karte") {
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.getByRole("radiogroup", { name: "Grundkarte" }).getByRole("radio", { name }).click();
  await expect(page.locator("main.swd-pm")).toHaveClass(name === "Satellit" ? /is-ground-satellite/ : /is-ground-seafloor/);
  await page.keyboard.press("Escape");
}

/** Since 2026-12-03 MapLibre draws the spots; a tap on the map hits them.
 *  Spot A (54 N, 10 E) sits in the middle of every `lat=54&lon=10` view.
 *  The keyboard list holds it once the layers are drawn. */
async function tapSpotA(page: Page) {
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  const box = (await page.locator(".swd-pm-ground").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

// Every spec here waits on MapLibre drawing in software WebGL on CI; with the
// longer wait for drawn spots (SPOTS_DRAWN) the 30 s per test can run out.
test.beforeEach(() => test.slow());

test("the wind opens as coloured particles over the bare map, a bare time slider and no legend", async ({ page }) => {
  const errors = await open(page, "mode=wind&lat=54&lon=10&z=9", false, true);
  await expect(page.getByRole("button", { name: "Wind", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".swd-pm-legend-float")).toHaveCount(0);
  // Since 2026-12-05 field and particles are layers inside the map; since
  // 2026-12-28 the colour field starts off and the streaks carry the colour.
  const ground = page.locator(".swd-pm-ground");
  await expect(ground).toHaveAttribute("data-layers", "particles");
  // Since 2026-12-28 Ebenen switches the wind's colour between the field
  // (white streaks over it) and the coloured streaks.
  await page.getByRole("button", { name: "Ebenen" }).click();
  const colour = page.getByRole("group", { name: "Windfarbe" });
  await expect(colour.getByRole("button", { name: "Farbige Partikel" })).toHaveAttribute("aria-pressed", "true");
  await colour.getByRole("button", { name: "Farbfläche" }).click();
  await expect(ground).toHaveAttribute("data-layers", "field particles");
  await colour.getByRole("button", { name: "Farbige Partikel" }).click();
  await expect(ground).toHaveAttribute("data-layers", "particles");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Zeit" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Abspielen" })).toHaveCount(0);
  // No values over the spots: the drawn marks carry none, nor does the list.
  await expect(page.locator(".swd-pm-keylist")).not.toContainText("kn");
  await page.waitForTimeout(800);
  await shot(page, "wind");
  expect(errors).toEqual([]);
});

test("Ebenen draws the wind as particles OR arrows, never both", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=10&z=9", false, true);
  await page.getByRole("button", { name: "Ebenen" }).click();
  const display = page.getByRole("group", { name: "Wind zeichnen als" });
  const particles = display.getByRole("button", { name: "Partikel" });
  const arrows = display.getByRole("button", { name: "Pfeile" });
  await expect(particles).toHaveAttribute("aria-pressed", "true");
  await arrows.click();
  await expect(arrows).toHaveAttribute("aria-pressed", "true");
  await expect(particles).toHaveAttribute("aria-pressed", "false");
  // Arrows carry no colour: the field comes with them; coloured streaks bring the particles back.
  const colour = page.getByRole("group", { name: "Windfarbe" });
  await expect(colour.getByRole("button", { name: "Farbfläche" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-layers", "field arrows");
  await colour.getByRole("button", { name: "Farbige Partikel" }).click();
  await expect(particles).toHaveAttribute("aria-pressed", "true");
  await arrows.click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await shot(page, "wind-arrows");
});

test("on the Spots map a spot shows only name, region and the way to the spot", async ({ page }) => {
  await open(page, "mode=spots&lat=54&lon=10&z=9");
  await expect(page.locator(".swd-pm-tile")).toHaveCount(0);
  await tapSpotA(page);
  const bar = page.getByRole("region", { name: "Spot A" });
  await expect(bar).toContainText("Region A");
  await expect(bar).not.toContainText("kn");
  const link = bar.getByRole("link", { name: "Zum Spot" });
  await expect(link).toHaveAttribute("href", /\/spot\//);
  await expect(link).not.toHaveAttribute("href", /daten/);
  // The in-view list is gone (2026-12-04, user decision): the map itself is the overview.
  await expect(page.getByRole("button", { name: "Spots im Ausschnitt" })).toHaveCount(0);
  await shot(page, "spots-callout");
});

test("the drawn spots are reachable by keyboard through a list that shows only on focus", async ({ page }) => {
  await open(page, "mode=spots&lat=54&lon=10&z=9");
  const list = page.getByRole("group", { name: "Spots auf der Karte" });
  const button = list.getByRole("button", { name: "Spot A" });
  await expect(button).toHaveCount(1, SPOTS_DRAWN);
  // Invisible until focused (1 px, clipped) ...
  expect((await list.boundingBox())!.width).toBeLessThanOrEqual(1);
  await button.focus();
  // ... then a small panel.
  expect((await list.boundingBox())!.width).toBeGreaterThan(40);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Spot A" })).toContainText("Region A");
  await expect(button).toHaveAttribute("aria-pressed", "true");
});

test("a tap on a group of spots flies in close, like a tap on one spot", async ({ page }) => {
  // Two spots a few kilometres apart are one group from far out. Since
  // 2026-12-06 the tap flies to where both just fit (at most the single-spot
  // zoom), not only to where the group splits (shared zoom 8).
  await mockBackend(page, undefined, true, { validTimes: HOURS });
  const near = (id: string, name: string, lat: number, lon: number) => ({
    id, slug: name.toLowerCase().replace(" ", "-"), name, region_id: null, region_name: "Region A", region_country: "DE",
    location: { lat, lon }, sports: ["kitesurf"], image: null, facing: null, water_type: [], bottom_type: [], level: [], water_character: [],
    style: [], facilities: null, best_months: null, typical_wind_kt: 18, typical_wave_height_m: null,
  });
  const twins = [near("00000000-0000-4000-8000-00000000000a", "Spot A", 54, 10), near("00000000-0000-4000-8000-00000000000c", "Spot C", 54.03, 10.06)];
  await page.route(/:8000\/spots(\?.*)?$/, (route) => route.fulfill({ json: twins }));
  await page.goto("/map?mode=spots&lat=54&lon=10&z=6");
  const group = page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "2 Spots. Heranzoomen" });
  await expect(group).toHaveCount(1, SPOTS_DRAWN);
  await group.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "2 Spots. Heranzoomen" })).toHaveCount(0, { timeout: 8000 });
  await expect.poll(() => Number(new URL(page.url()).searchParams.get("z")), { timeout: 8000 }).toBeGreaterThanOrEqual(10);
  await expect.poll(() => Number(new URL(page.url()).searchParams.get("z"))).toBeLessThanOrEqual(12);
});

test("on the wind map a spot puts \"Zum Spot\" (Daten) into the strip, and a tap on an hour moves the clock", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=10&z=9");
  await tapSpotA(page);
  await expect(page.locator(".swd-pm-bar")).toHaveCount(0);
  // H06 (2026-12-22): one bar per hour in a strip along the bottom edge.
  const tile = page.getByRole("region", { name: "Vorhersage und Zeit" });
  await expect(tile.getByRole("link", { name: /Zum Spot/ })).toHaveAttribute("href", /daten/);
  await expect(tile.locator(".swd-pm-tile-bar").first()).toBeVisible();
  const status = tile.locator(".swd-pm-tile-head [role=status]");
  const before = await status.innerText();
  const band = (await tile.locator(".swd-pm-strip-band").boundingBox())!;
  await page.mouse.click(band.x + band.width / 2 + 4 * band.width, band.y + 40);
  await expect(status).not.toHaveText(before);
  await shot(page, "wind-spot");
});

test("waves are colour plus arrows in the direction of travel, without a legend", async ({ page }) => {
  await open(page, "mode=waves&lat=54&lon=5&z=8", true);
  await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-layers", "field arrows");
  // 2026-11-21: the wave legend is gone too.
  await expect(page.locator(".swd-pm-legend-float")).toHaveCount(0);
  await page.getByRole("button", { name: "Ebenen" }).click();
  await expect(page.getByRole("checkbox", { name: "Pfeile (Laufrichtung)" })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(900);
  await shot(page, "waves");
});

// 2026-12-28: the map opens on Satellit in both site themes; the dark map
// ("Karte dunkel", 2026-12-25 to 12-27) is gone, and nothing remembers it.
test("opens on Satellit with no dark map to choose", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("sw-theme", "light"));
  const errors = await open(page, "mode=wind&lat=54&lon=10&z=9");
  const main = page.locator("main.swd-pm");
  await expect(main).not.toHaveClass(/is-dark/);
  await expect(main).toHaveClass(/is-ground-satellite/);
  await expect(main).not.toHaveClass(/is-map-/);
  // The boot picture (mapPoster.ts) keeps the ground clear until the map drew its first view.
  await expect(page.locator("#swd-map-poster")).toHaveCount(0, { timeout: 30_000 });
  expect(await main.locator(".swd-pm-ground").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(30, 42, 51)");
  await page.getByRole("button", { name: "Ebenen" }).click();
  await expect(page.getByRole("checkbox", { name: "Karte dunkel" })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Höhenlinien" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("dark theme turns the panels dark but keeps Karte's land light", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("sw-theme", "dark"));
  await open(page, "mode=wind&lat=54&lon=10&z=9");
  await expect(page.locator("main.swd-pm")).toHaveClass(/is-dark/);
  const tile = await page.locator(".swd-pm-tile").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(tile).toBe("rgb(26, 31, 36)");
  await chooseGround(page, "Karte");
  const ground = await page.locator("main.swd-pm .swd-pm-ground").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(ground).toBe("rgb(238, 239, 231)");
  await page.waitForTimeout(800);
  await shot(page, "dark-wind");
  await page.getByRole("button", { name: "Wellen", exact: true }).click();
  await page.waitForTimeout(900);
  await shot(page, "dark-waves");
});

test("the mode pill keeps one width and switching modes adds no history", async ({ page }) => {
  await open(page, "mode=spots&lat=54&lon=10&z=7", true);
  const pill = page.locator(".swd-island-toggle");
  const widths: number[] = [];
  const length = await page.evaluate(() => history.length);
  for (const name of ["Wind", "Wellen", "Spots"]) {
    await page.getByRole("button", { name, exact: true }).click();
    widths.push(Math.round((await pill.boundingBox())!.width));
  }
  expect(new Set(widths).size).toBe(1);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test("a tap on the wind or wave map opens that point's forecast in the time strip", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=5&z=8", true);
  // No hover pill any more (2026-11-21).
  await page.mouse.move(200, 300);
  await expect(page.locator(".swd-pm-tip")).toHaveCount(0);
  await page.mouse.click(200, 300);
  const tile = page.getByRole("region", { name: "Vorhersage und Zeit" });
  // Simplified 2026-11-21: the forecast sits in the strip's hour columns.
  await expect(tile.locator(".swd-pm-tile-bar").first()).toBeVisible();
  await expect(tile.locator(".swd-pm-tile-source")).toContainText("Wind");
  await expect(page.locator(".swd-pm-tapmark")).toHaveCount(1);
  // The tapped place is the shared pin (2026-11-28).
  await expect(page.locator(".swd-pm-tapmark .swd-mark-tap svg")).toHaveCount(1);
  await tile.getByRole("button", { name: "Vorhersage schließen" }).click();
  await expect(page.locator(".swd-pm-tile.has-forecast")).toHaveCount(0);
  await shot(page, "waves-point");
});

test("in the forecast strip a mouse drag and the wheel move the clock", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("mobile"), "mouse only; touch taps and pans natively");
  await open(page, "mode=wind&lat=54&lon=5&z=8", true);
  await page.mouse.click(400, 300);
  const tile = page.getByRole("region", { name: "Vorhersage und Zeit" });
  await expect(tile.locator(".swd-pm-tile-bar").first()).toBeVisible();
  const strip = tile.getByRole("slider", { name: "Stunde wählen" });
  const status = tile.locator(".swd-pm-tile-head [role=status]");
  const band = (await tile.locator(".swd-pm-strip-band").boundingBox())!;
  const y = band.y + 40;
  const before = await status.innerText();
  // Dragging the strip to the left brings later hours under the band.
  await page.mouse.move(band.x + 300, y);
  await page.mouse.down();
  await page.mouse.move(band.x + 300 - 4 * band.width, y, { steps: 8 });
  await page.mouse.up();
  await expect(status).not.toHaveText(before);
  // The strip IS the clock: the wheel moves it, and the time with it.
  const dragged = await status.innerText();
  const start = await strip.evaluate((element) => element.scrollLeft);
  await strip.hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(() => strip.evaluate((element) => element.scrollLeft)).toBeGreaterThan(start + 60);
  await expect(status).not.toHaveText(dragged);
});

test("Ebenen switches Satellit and Karte and turns each into a globe", async ({ page }) => {
  const errors = await open(page, "mode=spots&lat=54&lon=10&z=7");
  const main = page.locator("main.swd-pm");
  // The ground choice is there on the spot map too, not only for the weather.
  // Since 2026-12-20 the layer field grows out of the island's layer button,
  // exactly as wide as the island.
  await page.getByRole("button", { name: "Ebenen" }).click();
  const ground = page.getByRole("group", { name: "Ebenen" });
  // Since 2026-12-26 the grounds are tiles side by side, name beneath; two
  // since 2026-12-28 (Gelände and Karte are gone).
  const grounds = ground.getByRole("radiogroup", { name: "Grundkarte" });
  await expect(grounds.getByRole("radio")).toHaveText(["Satellit", "Karte"]);
  await expect(grounds.getByRole("radio", { name: "Satellit" })).toHaveAttribute("aria-checked", "true");
  const tiles = await grounds.getByRole("radio").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
  expect(new Set(tiles.map(Math.round)).size).toBe(1);
  await expect(main).toHaveClass(/is-ground-satellite/);
  await expect.poll(async () => Math.round((await ground.boundingBox())!.width))
    .toBe(Math.round((await page.getByRole("toolbar", { name: "Kartensteuerung" }).boundingBox())!.width));
  // The sources stand short at the map's bottom left (2026-12-28, before
  // behind a "!" here) and lead to the full text on Daten & Fragen.
  await expect(ground.getByRole("button", { name: "Kartenquellen" })).toHaveCount(0);
  const sources = page.getByRole("link", { name: "Kartenquellen unter Daten & Fragen" });
  await expect(sources).toContainText("Esri");
  await expect(sources).toContainText("OpenStreetMap");
  await expect(sources).toHaveAttribute("href", "/fragen#kartenquellen");
  // Karte no longer brings the water depths along (2026-12-28); they
  // are switched on by hand.
  const depths = page.getByRole("checkbox", { name: "Wassertiefen" });
  await expect(depths).not.toBeChecked();
  await grounds.getByRole("radio", { name: "Karte" }).click();
  await expect(main).toHaveClass(/is-ground-seafloor/);
  await expect(depths).not.toBeChecked();
  await expect(sources).toContainText("EMODnet");
  await expect(sources).toContainText("Mapterhorn");
  await expect(sources).not.toContainText("Esri");
  await depths.check({ force: true });
  await expect(depths).toBeChecked();
  await depths.uncheck({ force: true });
  await expect(main).toHaveClass(/is-ground-seafloor/);
  await grounds.getByRole("radio", { name: "Satellit" }).click();
  await page.getByRole("checkbox", { name: "Globus" }).check({ force: true });
  await expect(main).toHaveClass(/is-globe/);
  // The globe keeps the zoom (2026-12-27): no flight out first.
  const zoomInUrl = () => page.evaluate(() => Number(new URL(location.href).searchParams.get("z")));
  await page.waitForTimeout(1_000);
  expect(await zoomInUrl()).toBeCloseTo(7, 1);
  await grounds.getByRole("radio", { name: "Karte" }).click();
  await expect(main).toHaveClass(/is-ground-seafloor/);
  await expect(main).toHaveClass(/is-globe/);
  await page.getByRole("checkbox", { name: "Globus" }).uncheck({ force: true });
  await expect(main).not.toHaveClass(/is-globe/);
  await page.waitForTimeout(1_000);
  expect(await zoomInUrl()).toBeCloseTo(7, 1);
  await shot(page, "ground-globe");
  expect(errors).toEqual([]);
});

// 2026-11-28: the forecast strip is minimal — no coordinates, no spelled-out
// reading. Since H06 (2026-12-22) "Jetzt" shows only once the clock has left
// the current hour, and jumps back.
test("the forecast strip shows no coordinates and Jetzt appears away from now and jumps back", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=5&z=8", true);
  await page.mouse.click(400, 300);
  const tile = page.getByRole("region", { name: "Vorhersage und Zeit" });
  await expect(tile.locator(".swd-pm-tile-bar").first()).toBeVisible();
  await expect(tile).not.toContainText("° N");
  const now = tile.getByRole("button", { name: "Jetzt" });
  await expect(now).toHaveCount(0);
  const status = tile.locator(".swd-pm-tile-head [role=status]");
  const atNow = await status.innerText();
  await tile.getByRole("slider", { name: "Stunde wählen" }).focus();
  for (let step = 0; step < 2; step += 1) await page.keyboard.press("ArrowRight");
  await expect(status).not.toHaveText(atNow);
  await expect(now).toBeVisible();
  await now.click();
  await expect(status).toHaveText(atNow);
  await expect(now).toHaveCount(0);
});

// A spot's Daten tab opens Wind and Wellen only. `only=spots` (what landing
// and results linked to from 2026-11-28 to 2026-12-01) is still honoured for
// links shared in that time; new links carry it no longer.
test("only=spots offers no mode switch; toggle=0 offers Wind and Wellen", async ({ page }) => {
  await mockBackend(page, undefined, true, { validTimes: HOURS });
  await page.goto("/map?mode=spots&only=spots&lat=54&lon=10&z=7");
  await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Kartenmodus" })).toHaveCount(0);
  await expect(page.locator("main.swd-pm")).toHaveClass(/is-spots/);
  // A wind link with only=spots still lands on the spots.
  await page.goto("/map?mode=wind&only=spots&lat=54&lon=10&z=7");
  await expect(page.locator("main.swd-pm")).toHaveClass(/is-spots/);
  await page.goto("/map?mode=wind&toggle=0&lat=54&lon=10&z=7");
  const modes = page.getByRole("group", { name: "Kartenmodus" });
  await expect(modes.getByRole("button")).toHaveText([/Wind/, /Wellen/]);
});

/** Colours of the page at map coordinates, read from a screenshot (decoded in the page). */
async function coloursAt(page: Page, points: [number, number][]) {
  const at = await page.evaluate((lngLats) => {
    const map = (window as unknown as { __swdMap: { project(at: [number, number]): { x: number; y: number }; getContainer(): HTMLElement } }).__swdMap;
    const box = map.getContainer().getBoundingClientRect();
    return lngLats.map((lngLat) => { const p = map.project(lngLat); return [box.left + p.x, box.top + p.y]; });
  }, points);
  const png = (await page.screenshot()).toString("base64");
  return page.evaluate(async ({ png, at }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const scale = image.width / window.innerWidth;
    return at.map(([x, y]) => Array.from(context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data.slice(0, 3)));
  }, { png, at });
}

const colourDistance = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Option 2 (2026-12-28): the water mask is a pass of the map itself, not a
// second map with its own WebGL context (2026-12-06 to 12-28). The wave
// colour still stops at the real coast: land looks as it does without it.
test("the wave colour stops at the coast with one WebGL context only (option 2)", async ({ page }) => {
  await replayTiles(page);
  await page.addInitScript(() => { (window as unknown as { __swdMapTest: boolean }).__swdMapTest = true; });
  await open(page, "mode=spots&lat=54&lon=10&z=9", true, true);
  await expect(page.locator(".swd-pm canvas")).toHaveCount(1);
  // Inland Holstein, and the open Baltic north-east of Kiel.
  const land: [number, number] = [9.75, 53.85], sea: [number, number] = [10.75, 54.55];
  await page.waitForTimeout(1500);
  const [landBefore, seaBefore] = await coloursAt(page, [land, sea]);
  await page.getByRole("button", { name: "Wellen", exact: true }).click();
  await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-layers", /field/);
  await page.waitForTimeout(2500);
  await expect(page.locator(".swd-pm canvas")).toHaveCount(1);
  const [landAfter, seaAfter] = await coloursAt(page, [land, sea]);
  // The sea takes the wave colour, the land keeps its picture.
  expect(colourDistance(seaBefore, seaAfter)).toBeGreaterThan(25);
  expect(colourDistance(landBefore, landAfter)).toBeLessThan(12);
});

// 2026-12-25: a pick flies in seen straight from above (tilting is only ever
// the rider's own gesture, 2026-12-26) and the back disc sits where the spot
// page has it. The search is a lupe on the right that mirrors the back arrow;
// since 2026-12-28 a tap opens the panel straight out of it (before it first
// rolled to the middle and opened into a slim field). A pick flies to the
// spot on the map.
test("the search lupe mirrors back, opens the panel at once and finds a spot on the flat map", async ({ page }) => {
  const errors = await open(page, "mode=spots&lat=48&lon=2&z=5");
  // Measured against the map itself (a page scrollbar narrows it).
  const viewport = (await page.locator(".swd-pm").boundingBox())!;
  const desktop = viewport.width >= 640;

  const back = (await page.getByRole("button", { name: "Zurück" }).first().boundingBox())!;
  const edge = desktop ? Math.max(32, (viewport.width - 1570) / 2 + 32) : 16;
  expect(back.x - viewport.x).toBeCloseTo(edge, 0);
  expect(back.y).toBeCloseTo(desktop ? 48 : 36, 0);

  const entry = page.getByRole("button", { name: "Jetzt suchen" });
  const disc = (await entry.boundingBox())!;
  // The mirror image: same size, same row, same distance to its edge.
  expect(Math.round(disc.width)).toBe(Math.round(back.width));
  expect(Math.round(disc.height)).toBe(Math.round(back.height));
  expect(disc.y).toBeCloseTo(back.y, 0);
  expect(viewport.x + viewport.width - (disc.x + disc.width)).toBeCloseTo(edge, 0);

  await entry.click();
  const panel = page.getByRole("dialog", { name: "Suche" });
  await expect(panel).toBeVisible();
  // The lupe stays where it was: no field in between (measured straight from
  // the element, which the panel hides while it is up).
  const still = await page.locator(".swd-pm-search-disc").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, width: rect.width };
  });
  expect(Math.round(still.width)).toBe(Math.round(disc.width));
  expect(still.x).toBeCloseTo(disc.x, 0);
  await expect.poll(async () => (await panel.boundingBox())?.width ?? 0).toBeGreaterThan(300);
  await panel.getByRole("combobox").fill("Spot A");
  await panel.getByRole("option", { name: /Spot A/ }).first().click();

  // Stays on the map and flies close to the spot, seen from above.
  await expect(page).toHaveURL(/\/map/);
  await expect.poll(() => Number(new URL(page.url()).searchParams.get("z")), { timeout: 20_000 }).toBeGreaterThanOrEqual(13);
  await expect.poll(() => Number(new URL(page.url()).searchParams.get("lat"))).toBeCloseTo(54, 0);
  expect(errors).toEqual([]);
});

// 2026-12-26 (user decision): the map starts flat and tilts only on purpose —
// right-click and drag on a computer, two fingers on a phone — so the wind
// can be seen over the terrain. The globe never tilts. Since 2026-12-27 it
// turns too, on Karte; Satellit levels the view and turns north up.
// 2026-12-28: calmer, and a sideways drag only turns, and the 3D view comes
// back after Satellit or the globe. Later that day the user's own setting
// (mouseCamera.ts): the same turn per pixel anywhere, smoothed, up to 80°;
// up to 65° since the evening (user's pick), before MapLibre shows sky.
test("right-click and drag tilts and turns Karte, Satellit levels it, the way back keeps the 3D view", async ({ page }) => {
  // Many drags, two ground swaps and the globe: slow on CI's software GPU,
  // where the load governor also reloads the field coarse (option 10).
  test.setTimeout(180_000);
  const errors = await open(page, "mode=wind&lat=46&lon=8&z=10");
  const ground = page.locator(".swd-pm-ground");
  await chooseGround(page, "Karte");
  await expect(ground).not.toHaveAttribute("data-tilted", "true");
  const box = (await ground.boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const drag = async (dx: number, dy: number, y0 = cy) => {
    await page.mouse.move(cx, y0);
    await page.mouse.down({ button: "right" });
    for (let step = 1; step <= 20; step += 1) await page.mouse.move(cx + (dx * step) / 20, y0 + (dy * step) / 20);
    await page.mouse.up({ button: "right" });
    // The map follows the hand smoothly; data-bearing follows its moveend.
    await page.waitForTimeout(700);
  };
  // Diagonal: up tilts, sideways turns.
  await drag(200, -160);
  await expect(ground).toHaveAttribute("data-tilted", "true");
  await expect(ground).not.toHaveAttribute("data-bearing", "0");
  // 0.3° per pixel, not MapLibre's 0.8: about 60° here, not 160.
  const bearing = Number(await ground.getAttribute("data-bearing"));
  expect(Math.abs(bearing)).toBeGreaterThan(45);
  expect(Math.abs(bearing)).toBeLessThan(80);
  // Sideways with the hand drifting down: it turns, but stays tilted.
  await drag(-400, 40);
  await expect(ground).toHaveAttribute("data-tilted", "true");
  await expect(ground).not.toHaveAttribute("data-bearing", String(bearing));
  expect(errors).toEqual([]);
});

// 2026-12-28 (mouseCamera.ts): the same sideways pull turns the same high up
// and low down. MapLibre turned around the centre more than 100 px off it,
// less the further out the hand went. Its own test: on CI's software GPU the
// tilt test above has no room left for two more drags.
test("a sideways right-drag turns Karte by the same amount anywhere on screen", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, "mode=wind&lat=46&lon=8&z=10");
  const ground = page.locator(".swd-pm-ground");
  await chooseGround(page, "Karte");
  const box = (await ground.boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const turnBy = async (y0: number) => {
    const before = Number((await ground.getAttribute("data-bearing")) ?? 0);
    await page.mouse.move(cx, y0);
    await page.mouse.down({ button: "right" });
    for (let step = 1; step <= 10; step += 1) await page.mouse.move(cx + step * 10, y0);
    await page.mouse.up({ button: "right" });
    await expect.poll(async () => Number((await ground.getAttribute("data-bearing")) ?? 0)).not.toBe(before);
    await page.waitForTimeout(500);
    const after = Number(await ground.getAttribute("data-bearing"));
    return ((after - before + 540) % 360) - 180;
  };
  // Not lower than 150 px under the centre: the wind legend sits there.
  const high = await turnBy(cy - 150), low = await turnBy(cy + 150);
  expect(Math.abs(high - low)).toBeLessThanOrEqual(3);
  expect(high).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test("Karte draws 3D houses from zoom 15, Satellit takes them away (2026-12-27)", async ({ page }) => {
  // Hamburg's centre: tagged heights and estimated ones (docs/buildings-3d.md).
  // Recorded vector tiles: live ones made this wait on CI's network (flaky
  // 2026-12-28, option 49).
  await replayTiles(page);
  const errors = await open(page, "mode=wind&lat=53.5503&lon=9.993&z=16", false, true);
  const ground = page.locator(".swd-pm-ground");
  const houses = async () => Number((await ground.getAttribute("data-houses")) ?? 0);
  // Satellit is the start (2026-12-28) and carries none.
  expect(await houses()).toBe(0);
  await page.getByRole("button", { name: "Ebenen" }).click();
  const grounds = page.getByRole("radiogroup", { name: "Grundkarte" });
  await grounds.getByRole("radio", { name: "Karte", exact: true }).click();
  await expect.poll(houses, { timeout: 30_000 }).toBeGreaterThan(200);
  await grounds.getByRole("radio", { name: "Satellit", exact: true }).click();
  await expect.poll(houses).toBe(0);
  expect(errors).toEqual([]);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });

  test("two fingers pushed up tilt the map", async ({ page }) => {
    const errors = await open(page, "mode=wind&lat=46&lon=8&z=10");
    await chooseGround(page, "Karte");
    const ground = page.locator(".swd-pm-ground");
    const box = (await ground.boundingBox())!;
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const fingers = (dy: number) => [{ x: cx - 60, y: cy + dy, id: 1 }, { x: cx + 60, y: cy + dy, id: 2 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(0) });
    for (let dy = -10; dy >= -160; dy -= 10) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(dy) });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(ground).toHaveAttribute("data-tilted", "true");
    expect(errors).toEqual([]);
  });

  // 2026-12-27: two fingers turning turn Karte.
  test("two fingers turning turn the map", async ({ page }) => {
    const errors = await open(page, "mode=wind&lat=46&lon=8&z=10");
    await chooseGround(page, "Karte");
    const ground = page.locator(".swd-pm-ground");
    const box = (await ground.boundingBox())!;
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const fingers = (deg: number) => {
      const a = (deg * Math.PI) / 180;
      return [{ x: cx - 80 * Math.cos(a), y: cy - 80 * Math.sin(a), id: 1 }, { x: cx + 80 * Math.cos(a), y: cy + 80 * Math.sin(a), id: 2 }];
    };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(0) });
    for (let deg = 3; deg <= 60; deg += 3) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(deg) });
      await page.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(async () => Math.abs(Number(await ground.getAttribute("data-bearing")))).toBeGreaterThan(20);
    expect(errors).toEqual([]);
  });
});

// 2026-12-25, variant 1 "Sprechblase mit Foto": the tapped spot's card sits on
// the spot itself, above it with its tip on it, and leads to the spot; the
// bar at the bottom of the map is gone.
test("a tapped spot shows its card on the spot, not at the bottom", async ({ page }) => {
  const errors = await open(page, "mode=spots&lat=54&lon=10&z=9");
  await tapSpotA(page);
  const card = page.getByRole("link", { name: "Zum Spot Spot A" });
  await expect(card).toBeVisible();
  await expect(page.locator(".swd-pm-dock a")).toHaveCount(0);
  // Once the flight has landed the card stands right above the spot.
  await expect.poll(() => Number(new URL(page.url()).searchParams.get("z")), { timeout: 20_000 }).toBeGreaterThanOrEqual(13);
  await page.waitForTimeout(600);
  const anchor = (await page.locator(".swd-pm-callout").boundingBox())!;
  const box = (await card.boundingBox())!;
  expect(box.x + box.width / 2).toBeCloseTo(anchor.x, 0);
  expect(anchor.y - (box.y + box.height)).toBeCloseTo(24, 0);
  await card.click();
  await expect(page).toHaveURL(/\/spot\/|\/spots\//);
  expect(errors).toEqual([]);
});

// 2026-12-26: a tapped spot is zoomed onto in a straight line ("einfach
// straight ranzoomen"): before, easeTo let it drift outward first and the
// animated padding bent its way. Its card rides on it, frame by frame.
test("a tapped spot is zoomed onto in a straight line", async ({ page }) => {
  await open(page, "mode=spots&lat=53.6&lon=9.2&z=7");
  const list = page.getByRole("group", { name: "Spots auf der Karte" });
  await expect(list.getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  await page.evaluate(() => {
    const track: { x: number; y: number }[] = [];
    (window as unknown as { __track: typeof track }).__track = track;
    const sample = () => {
      const anchor = document.querySelector(".swd-pm-callout");
      if (anchor) { const box = anchor.getBoundingClientRect(); track.push({ x: box.left, y: box.top }); }
      if (track.length < 600) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await list.getByRole("button", { name: "Spot A" }).focus();
  await page.keyboard.press("Enter");
  // Slow on purpose since 2026-12-27 (up to 2.2 s).
  await page.waitForTimeout(2600);
  const track = await page.evaluate(() => (window as unknown as { __track: { x: number; y: number }[] }).__track);
  // CI's software WebGL draws only about ten frames of the flight.
  expect(track.length).toBeGreaterThanOrEqual(6);
  const start = track[0];
  const end = track[track.length - 1];
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  let off = 0;
  let back = 0;
  let last = Infinity;
  for (const point of track) {
    // Distance from the straight line start → end, and steps away from the end.
    off = Math.max(off, Math.abs((end.x - start.x) * (start.y - point.y) - (start.x - point.x) * (end.y - start.y)) / Math.max(length, 1));
    const left = Math.hypot(end.x - point.x, end.y - point.y);
    back = Math.max(back, left - last);
    last = Math.min(last, left);
  }
  console.log(`zoom path: ${track.length} frames, ${length.toFixed(0)} px, off ${off.toFixed(1)} px, back ${back.toFixed(1)} px`);
  expect(off).toBeLessThan(4);
  expect(back).toBeLessThan(2);
});

// Variante C (2026-12-27): switching the ground keeps a still of the old
// map until the new one's tiles are in, the chosen tile pulses meanwhile,
// then the new ground wipes up over it from the bottom and the still goes.
test("switching the ground bridges the load with a still that the new ground wipes up over", async ({ page }) => {
  const errors = await open(page, "mode=spots&lat=54&lon=10&z=9");
  // A slow network: every height Karte's land needs takes a second.
  await page.route(/tiles\.mapterhorn\.com\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  });
  await page.waitForTimeout(800);
  // Every mask the still is given and every pulse of the chosen tile, kept
  // from the mutation records themselves: on a slow runner the last wipe
  // step and the removal land in one task, and a lookup in the document
  // afterwards found nothing (flaky on CI 2026-12-28, option 49).
  await page.evaluate(() => {
    const seen = { wipes: [] as string[], pulsed: false };
    (window as unknown as { __swap: typeof seen }).__swap = seen;
    new MutationObserver((records) => {
      for (const record of records) {
        const target = record.target as HTMLElement;
        if (record.attributeName === "data-ground-loading" && target.hasAttribute?.("data-ground-loading")) seen.pulsed = true;
        if (record.attributeName === "style" && target.classList?.contains("swd-ground-swap")) {
          const value = target.style.getPropertyValue("mask-image") || target.style.getPropertyValue("-webkit-mask-image");
          if (value) seen.wipes.push(value);
        }
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["style", "data-ground-loading"] });
  });
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.getByRole("radiogroup", { name: "Grundkarte" }).getByRole("radio", { name: "Karte" }).click();
  const still = page.locator(".swd-pm .swd-ground-swap");
  await expect(still).toHaveCount(1);
  // The still holds the old picture, not an empty canvas.
  const painted = await still.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4 * 97) if (data[i] > 0) opaque += 1;
    return opaque;
  });
  expect(painted).toBeGreaterThan(100);
  if (SHOTS) for (let n = 0; n < 8; n += 1) { await page.screenshot({ path: `${SHOTS}/swap-${n}.png` }); await page.waitForTimeout(250); }
  // Once loaded the new ground wipes up from the bottom edge and the still
  // is gone — well before the 8 s a ground that never loads waits; nothing
  // pulses.
  const waited = Date.now();
  await expect(still).toHaveCount(0, { timeout: 12_000 });
  expect(Date.now() - waited).toBeLessThan(7_000);
  const swap = await page.evaluate(() => (window as unknown as { __swap: { wipes: string[]; pulsed: boolean } }).__swap);
  // The chosen tile pulsed while the new ground loaded.
  expect(swap.pulsed).toBe(true);
  expect(swap.wipes.some((value) => /linear-gradient\(to top/.test(value))).toBe(true);
  await expect(page.locator("[data-ground-loading]")).toHaveCount(0);
  await expect(page.locator("main.swd-pm")).toHaveClass(/is-ground-seafloor/);
  expect(errors).toEqual([]);
});

// 2026-12-27: without a shared camera (the landing's map pill) the map opens
// over Europe with every spot in view, no longer close in on one coast.
test("without a camera in the link the map opens over Europe with every spot in view", async ({ page }) => {
  await mockBackend(page, undefined, true, { validTimes: HOURS });
  const at = (n: number, name: string, lat: number, lon: number) => ({
    id: `00000000-0000-4000-8000-00000000010${n}`, slug: name.toLowerCase().replace(" ", "-"), name, region_id: null, region_name: "Region", region_country: "ES",
    location: { lat, lon }, sports: ["kitesurf"], image: null, facing: null, water_type: [], bottom_type: [], level: [], water_character: [],
    style: [], facilities: null, best_months: null, typical_wind_kt: 18, typical_wave_height_m: null,
  });
  // The Canaries are the densest coast; far-off spots do not widen the view.
  const spots = [
    at(1, "Lanzarote", 29.0, -13.5), at(2, "Teneriffa", 28.1, -16.5), at(3, "Fuerteventura", 28.3, -14.0),
    at(4, "Fehmarn", 54.4, 11.2), at(5, "Naxos", 37.1, 25.4), at(6, "Kapstadt", -33.9, 18.4),
  ];
  await page.route(/:8000\/spots(\?.*)?$/, (route) => route.fulfill({ json: spots }));
  await page.goto("/map?mode=spots");
  const list = page.getByRole("group", { name: "Spots auf der Karte" });
  await expect(list.getByRole("button", { name: "Fehmarn" })).toHaveCount(1, SPOTS_DRAWN);
  await expect(list.getByRole("button", { name: "Naxos" })).toHaveCount(1);
  await expect(list.getByRole("button", { name: /Lanzarote|Teneriffa|Fuerteventura|Spots\. Heranzoomen/ }).first()).toBeVisible();
  await expect(list.getByRole("button", { name: "Kapstadt" })).toHaveCount(0);
  const z = await page.evaluate(() => Number(new URL(location.href).searchParams.get("z")));
  expect(z).toBeLessThanOrEqual(6);
  await shot(page, "europe-start");
});

// "Orte an den Spots" (2026-12-26): the spot page's places around the spots
// in view, from zoom 14, with the spot page's own request and card row.
test("Ebenen shows the places around the spots in view and opens their cards", async ({ page }) => {
  // Routes added later win, so the places mock comes after the backend's.
  const errors = await open(page, "mode=spots&lat=54&lon=10&z=16");
  const asked: string[] = [];
  await page.route(/\/map\/pois(\?.*)?$/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ json: {
      source: "OpenStreetMap", attribution: "© OpenStreetMap-Mitwirkende", incomplete: false,
      items: [
        { id: "node/1", category: "parking", name: "Strandparkplatz", lat: 54.0008, lon: 10.0012, distance_m: 110, osm_url: "https://www.openstreetmap.org/node/1" },
        { id: "node/2", category: "cafe", name: "Dünen Café", lat: 53.9992, lon: 9.9985, distance_m: 160, osm_url: "https://www.openstreetmap.org/node/2" },
      ],
    } });
  });
  const pins = page.locator(".swd-pm .swd-poi:not([hidden])");
  // Off by default: nothing asked, nothing drawn.
  await page.waitForTimeout(400);
  expect(asked).toEqual([]);
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.locator("label[for=swd-pm-layer-places]").click();
  await expect(page.getByRole("checkbox", { name: "Orte an den Spots" })).toBeChecked();
  await expect(pins).toHaveCount(2);
  expect(asked).toHaveLength(1);
  expect(new URL(asked[0]).searchParams.get("radius_m")).toBe("3000");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Café: Dünen Café" }).click();
  const row = page.locator(".swd-pm .swd-poi-row");
  await expect(row).toBeVisible();
  await expect(row.locator(".swd-poi-card")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Café: Dünen Café" })).toHaveAttribute("data-selected", "true");
  await shot(page, "places");
  // A tap on the map closes the cards; switching Orte off removes the pins.
  const box = (await page.locator(".swd-pm-ground").boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + box.height / 2);
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.locator("label[for=swd-pm-layer-places]").click();
  await expect(pins).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** The colour at a viewport point, read from a screenshot in the page. */
async function colourAt(page: Page, x: number, y: number): Promise<[number, number, number]> {
  const png = (await page.screenshot({ clip: { x: x - 1, y: y - 1, width: 3, height: 3 } })).toString("base64");
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const [r, g, b] = context.getImageData(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2), 1, 1).data;
    return [r, g, b] as [number, number, number];
  }, png);
}

// 2026-12-26: while the map's field is not public, the spot colours come
// from the spots' point forecasts (/spots/live), not from the field.
test("without a public field the spot dots take the point forecast's wind colour", async ({ page }) => {
  const asked: string[] = [];
  await mockBackend(page);
  await page.route(/\/spots\/live\?/, (route) => {
    const ids = new URL(route.request().url()).searchParams.get("ids")!.split(",");
    asked.push(...ids);
    return route.fulfill({ json: ids.map((id) => ({ spot_id: id, model: "icon-eu", time: null, current: { wind: 20, gust: 26, dir: 250, air: 15, sst: 12, swell: 1, period: 8, swell_dir: 270 } })) });
  });
  await page.goto("/map?mode=spots&lat=54&lon=10&z=9");
  await expect(page.locator(".swd-pm-ground[data-map-ready]")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  await expect.poll(() => asked).toContain("00000000-0000-4000-8000-000000000001");
  const box = (await page.locator(".swd-pm-ground").boundingBox())!;
  // The dot's core, no longer the ink (#1A1F24) of a spot without a value.
  await expect.poll(async () => {
    const [r, g, b] = await colourAt(page, box.x + box.width / 2, box.y + box.height / 2);
    return Math.abs(r - 0x1a) + Math.abs(g - 0x1f) + Math.abs(b - 0x24) > 60;
  }, SPOTS_DRAWN).toBe(true);
  // The full-screen map keeps no scrollbar gutter (Firefox drew it as a
  // grey strip on the right), and gives it back when it closes.
  await expect(page.locator("html")).toHaveCSS("scrollbar-gutter", "auto");
  await shot(page, "live-tones");
});

// Ebenen (2026-12-26): the grounds as real coastal crops, and the field no
// taller than its rows need.
test("Ebenen shows real ground crops", async ({ page }) => {
  const errors = await open(page, "mode=spots&lat=54&lon=10&z=9");
  await page.getByRole("button", { name: "Ebenen" }).click();
  // Satellit from one of six coasts; Karte (Europe only) always Crozon.
  const thumbs = page.locator(".swd-island-ground .swd-island-thumb img");
  await expect(thumbs).toHaveCount(2);
  const sources = await thumbs.evaluateAll((images) => images.map((image) => (image as HTMLImageElement).getAttribute("src")));
  expect(sources[0]).toMatch(/^\/map-grounds\/\w+-satellite\.webp$/);
  expect(sources[1]).toBe("/map-grounds/crozon-seafloor.webp");
  await expect.poll(() => thumbs.evaluateAll((images) => images.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  const row = await page.locator("label[for=swd-pm-layer-depths]").boundingBox();
  expect(row!.height).toBeLessThanOrEqual(36);
  expect(errors).toEqual([]);
});

test("without a GPU the wind comes as arrows with their colour, particles one tap away (option 7)", async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { __swdMapTest: boolean }).__swdMapTest = true; });
  await open(page, "mode=wind&lat=54&lon=10&z=9");
  await page.waitForFunction(() => Boolean((window as unknown as { __swdMap?: unknown }).__swdMap));
  const software = await page.evaluate(() => {
    const gl = (window as unknown as { __swdMap: { getCanvas(): HTMLCanvasElement } }).__swdMap.getCanvas().getContext("webgl2")!;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(`${gl.getParameter(gl.RENDERER)} ${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : ""}`);
  });
  const ground = page.locator(".swd-pm-ground");
  if (!software) {
    await expect(ground).toHaveAttribute("data-layers", "particles");
    return;
  }
  await expect(ground).toHaveAttribute("data-layers", "field arrows");
  await page.getByRole("button", { name: "Ebenen" }).click();
  await page.getByRole("group", { name: "Wind zeichnen als" }).getByRole("button", { name: "Partikel" }).click();
  await expect(ground).toHaveAttribute("data-layers", /particles/);
});

test("after a lost WebGL context every weather layer draws again (option 1)", async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { __swdMapTest: boolean }).__swdMapTest = true; });
  const errors = await open(page, "mode=wind&lat=54&lon=10&z=9", false, true);
  await page.waitForFunction(() => Boolean((window as unknown as { __swdMap?: unknown }).__swdMap));
  const state = () => page.evaluate(() => {
    type Probe = { getCanvas(): HTMLCanvasElement; getLayer(id: string): { implementation?: { program?: WebGLProgram } } | undefined };
    const map = (window as unknown as { __swdMap: Probe }).__swdMap;
    try {
      const layer = map.getLayer("swd-particles");
      const program = layer?.implementation?.program;
      // A program from before the loss is dead: isProgram says false for it.
      const gl = map.getCanvas().getContext("webgl2")!;
      return { added: Boolean(layer), built: Boolean(program) && !gl.isContextLost() && gl.isProgram(program!) };
    } catch {
      return { added: false, built: false }; // the style is gone with the context
    }
  });
  await expect.poll(state).toEqual({ added: true, built: true });
  // Lose the context the way iOS does under memory pressure ...
  await page.evaluate(() => {
    const map = (window as unknown as { __swdMap: { getCanvas(): HTMLCanvasElement } }).__swdMap;
    const lose = map.getCanvas().getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
    (window as unknown as { __swdLose: WEBGL_lose_context }).__swdLose = lose;
    lose.loseContext();
  });
  await expect.poll(state).toEqual({ added: false, built: false });
  // ... and give it back: the layers return with new GL objects.
  await page.evaluate(() => (window as unknown as { __swdLose: WEBGL_lose_context }).__swdLose.restoreContext());
  await expect.poll(state, { timeout: 10_000 }).toEqual({ added: true, built: true });
  await expect(page.locator(".swd-pm-ground")).toHaveAttribute("data-layers", "particles");
  expect(errors).toEqual([]);
});

test("offline after loading, the map keeps its spots and field and says since when (option 4)", async ({ page, context }) => {
  const errors = await open(page, "mode=wind&lat=54&lon=10&z=9");
  const ground = page.locator(".swd-pm-ground");
  await expect(ground).toHaveAttribute("data-layers", /arrows|particles/);
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1, SPOTS_DRAWN);
  await context.setOffline(true);
  // Pan to where nothing is loaded yet: the loaded field stays, no error card.
  const box = (await ground.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 400, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("status").filter({ hasText: /Offline · Stand \d\d:\d\d/ })).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator(".swd-pm-message")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Spot A" })).toHaveCount(1);
  await context.setOffline(false);
  await expect(page.getByRole("status").filter({ hasText: "Offline" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a late answer for an earlier tap never replaces the forecast of the latest one (option 8)", async ({ page }) => {
  await open(page, "mode=wind&lat=54&lon=5&z=8", true);
  let calls = 0;
  await page.route(/\/weather-fields\/wind\/sample\/series/, async (route) => {
    const first = calls++ === 0;
    // The first tap's answer comes 3 s late and with a gale; the second's at once and calm.
    if (first) await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.fulfill({ json: { samples: HOURS.map((validAt) => ({
      product: "model_wind", publication_id: "publication-test", generation: 1, run_id: "run-test", provider: "dwd", model: "icon-eu",
      model_run: HOURS[0], valid_at: validAt, latitude: 50, longitude: 8, u_ms: 1, v_ms: 1,
      speed_ms: first ? 25 : 3, direction_from_deg: 248, gust_ms: first ? 30 : 4, temperature_c: 14, interpolation: "bilinear_uv", freshness: "fresh",
    })) } });
  });
  await page.mouse.click(200, 300);
  await page.mouse.click(420, 320);
  const bars = page.getByRole("region", { name: "Vorhersage und Zeit" }).locator(".swd-pm-tile-bar");
  await expect(bars.first()).toBeVisible();
  const heights = () => bars.evaluateAll((nodes) => nodes.slice(0, 6).map((node) => node.getAttribute("height")));
  const calm = await heights();
  await page.waitForTimeout(3500);
  expect(await heights()).toEqual(calm);
});

test("50 switches of mode and ground leave memory and GPU textures where they were (option 6)", async ({ page }) => {
  test.setTimeout(300_000);
  // Count the live WebGL textures of every context on the page.
  await page.addInitScript(() => {
    const live = { textures: 0 };
    (window as unknown as { __swdGl: typeof live }).__swdGl = live;
    for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
      const create = proto.createTexture, remove = proto.deleteTexture;
      proto.createTexture = function (this: WebGLRenderingContext) { const made = create.call(this); if (made) live.textures += 1; return made; };
      proto.deleteTexture = function (this: WebGLRenderingContext, texture: WebGLTexture | null) { if (texture) live.textures -= 1; return remove.call(this, texture); };
    }
  });
  const errors = await open(page, "mode=wind&lat=54&lon=10&z=9", true);
  const cdp = await page.context().newCDPSession(page);
  /** The page's own JS objects (objects, closures, arrays, strings) from a heap
   *  snapshot: the whole heap also holds DevTools' network records and JIT code,
   *  which grow with every request a test makes (measured 2026-12-28). */
  const appHeap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const chunks: string[] = [];
    const take = (event: { chunk: string }) => chunks.push(event.chunk);
    cdp.on("HeapProfiler.addHeapSnapshotChunk", take);
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    cdp.off("HeapProfiler.addHeapSnapshotChunk", take);
    const snapshot = JSON.parse(chunks.join("")) as { snapshot: { meta: { node_fields: string[]; node_types: [string[]] } }; nodes: number[] };
    const fields = snapshot.snapshot.meta.node_fields, types = snapshot.snapshot.meta.node_types[0];
    const type = fields.indexOf("type"), size = fields.indexOf("self_size");
    const own = new Set(["object", "closure", "array", "string", "concatenated string", "sliced string"]);
    let total = 0;
    for (let i = 0; i < snapshot.nodes.length; i += fields.length) if (own.has(types[snapshot.nodes[i + type]])) total += snapshot.nodes[i + size];
    return total;
  };
  const measure = async () => {
    await page.waitForTimeout(1500);
    const textures = await page.evaluate(() => (window as unknown as { __swdGl: { textures: number } }).__swdGl.textures);
    return { heap: await appHeap(), textures };
  };
  const modes = page.getByRole("group", { name: "Kartenmodus" });
  const round = async () => {
    await modes.getByRole("button", { name: "Wellen", exact: true }).click();
    await modes.getByRole("button", { name: "Wind", exact: true }).click();
  };
  // Warm up: the first rounds fill the bounded caches (tiles, field textures).
  for (let i = 0; i < 3; i += 1) { await round(); await chooseGround(page, "Karte"); await chooseGround(page, "Satellit"); }
  const before = await measure();
  for (let i = 0; i < 20; i += 1) await round(); // 40 mode switches
  for (let i = 0; i < 5; i += 1) { await chooseGround(page, "Karte"); await chooseGround(page, "Satellit"); } // 10 ground switches
  const after = await measure();
  expect(after.heap / before.heap).toBeLessThan(1.1);
  // A few tiles more or less in the caches; a leak was 2 textures per ground switch.
  expect(after.textures - before.textures).toBeLessThanOrEqual(6);
  expect(errors).toEqual([]);
});
