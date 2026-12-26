import { expect, test, type Page } from "@playwright/test";
import { SPOTS_DRAWN } from "./fixtures/publicMapBackend";

const VALDEVAQUEROS_ID = "11111111-1111-4111-8111-111111111111";

const searchResult = {
  resolved: "entities",
  treffer: 3,
  regionen: [{ id: "r1", slug: "tarifa", name: "Tarifa", center: null }],
  spots: [
    {
      id: VALDEVAQUEROS_ID,
      slug: "valdevaqueros",
      name: "Valdevaqueros",
      location: { lat: 36, lon: -5 },
      sports: ["kitesurf", "windsurf"],
      score: 0.82,
    },
  ],
};

// The results page resolves the light /search hits against the full catalogue
// (GET /spots?limit=100) via enrichSpots — a hit with no catalogue match is
// dropped, so the mock must carry the same spot in the backend catalogue shape.
const catalogueSpots = [
  {
    id: VALDEVAQUEROS_ID,
    slug: "valdevaqueros",
    name: "Valdevaqueros",
    region_id: "r1",
    region_name: "Tarifa",
    region_country: "ES",
    location: { lat: 36, lon: -5 },
    sports: ["kitesurf", "windsurf"],
    image: null,
    facing: null,
    water_type: [],
    bottom_type: [],
    level: [],
    water_character: [],
    style: [],
    facilities: null,
    best_months: null,
    typical_wind_kt: null,
    typical_wave_height_m: null,
  },
];

async function mockSearch(page: Page) {
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/search") return route.fulfill({ json: searchResult });
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: catalogueSpots, total: catalogueSpots.length, version: "t-1" } });
    }
    if (url.pathname === "/spots") return route.fulfill({ json: catalogueSpots });
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });
}

test("results keep their editorial page structure on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
  await mockSearch(page);
  await page.goto("/search?q=Tarifa");
  await expect(page.getByText("Valdevaqueros", { exact: true }).first()).toBeVisible();

  const header = await page.locator("header").boundingBox();
  const breadcrumb = await page.locator("main nav").boundingBox();
  expect(header).not.toBeNull();
  expect(breadcrumb).not.toBeNull();
  expect(header!.y + header!.height).toBeLessThanOrEqual(breadcrumb!.y);

  // The page fills the screen on its own; the footer is on the homepage only.
  await expect(page.locator("footer")).toHaveCount(0);
  const main = await page.locator("main").boundingBox();
  expect(Math.round(main!.y + main!.height)).toBeGreaterThanOrEqual(851);
});

test("the results page docks a minimal Spots map that stays put and hands a chosen spot to the column", async ({ page, browserName }) => {
  // Waits on a drawn spot, which software WebGL in CI makes slow (SPOTS_DRAWN).
  test.slow();
  // Since 2026-11-28 what sits beside the results from lg up is the site's one
  // map (public-map/), embedded. Since 2026-12-06 it is minimal: Spots only,
  // no mode switch, no list or layer glyph, no spot bar — a spot chosen on it
  // leads the result column instead. Its top is flush with the first result
  // row and it does not move while the results scroll.
  await mockSearch(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/search?q=Tarifa");
  await expect(page.getByText("Valdevaqueros", { exact: true }).first()).toBeVisible();

  await expect(page.locator(".leaflet-container")).toHaveCount(0);

  const map = page.locator(".swd-pm.is-embedded");
  await expect(map).toBeVisible();
  await expect(map).toHaveClass(/is-spots/);
  await expect(map.getByRole("group", { name: "Kartenmodus" })).toHaveCount(0);
  await expect(map.getByRole("button", { name: "Ebenen" })).toHaveCount(0);
  await expect(map.getByRole("button", { name: "Spots im Ausschnitt" })).toHaveCount(0);
  await expect(map.getByRole("button", { name: "Vergrößern" })).toBeVisible();
  await expect(map.getByRole("button", { name: "Zurück" })).toHaveCount(0);

  // The result column keeps its own measure beside the map, and the map's top
  // edge is level with the first result row.
  const mapBox = (await map.boundingBox())!;
  const firstRow = page.locator("main section").filter({ has: page.locator("div.grid") }).first();
  const rowBox = (await firstRow.boundingBox())!;
  const gridBox = (await firstRow.locator("div.grid").first().boundingBox())!;
  expect(gridBox.x + gridBox.width).toBeLessThanOrEqual(mapBox.x + 1);
  expect(Math.abs(rowBox.y - mapBox.y)).toBeLessThanOrEqual(1);

  // Steady: a scroll leaves the map exactly where it was.
  await page.evaluate(() => {
    const spacer = document.createElement("div");
    spacer.style.height = "1600px";
    document.querySelector("main section")!.parentElement!.appendChild(spacer);
  });
  await page.mouse.move(200, 600);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  const scrolledBox = (await map.boundingBox())!;
  expect(Math.abs(scrolledBox.y - mapBox.y)).toBeLessThanOrEqual(0.5);

  // A spot chosen on the map (keyboard twin of the drawn mark) becomes the
  // first tile of the column; there is no bar on the map.
  // Firefox on the CI runners has no WebGL2, so the map shows its "WebGL2 is
  // required" notice and never draws a spot (seen in the CI page snapshot,
  // 2026-12-07); the layout above holds there, choosing a drawn spot is
  // checked in Chromium and WebKit.
  if (browserName === "firefox") return;
  const mark = map.getByRole("group", { name: "Spots auf der Karte" }).getByRole("button", { name: "Valdevaqueros" });
  await expect(mark).toHaveCount(1, SPOTS_DRAWN);
  await mark.focus();
  await page.keyboard.press("Enter");
  // Since 2026-12-26 the picked tile leads without a heading; the row is
  // named for assistive tech only.
  const picked = page.getByRole("region", { name: "Auf der Karte gewählt" });
  await expect(picked).toBeVisible();
  await expect(page.getByRole("heading", { name: "Auf der Karte gewählt" })).toHaveCount(0);
  await expect(picked.getByRole("link", { name: /^Valdevaqueros/ })).toBeVisible();
  await expect(map.locator(".swd-pm-dock a")).toHaveCount(0);
});

test("on mobile the results page offers the map as a framed link, not a second map", async ({ page }) => {
  await mockSearch(page);
  await page.setViewportSize({ width: 393, height: 851 });
  await page.goto("/search?q=Tarifa");
  await expect(page.getByText("Valdevaqueros", { exact: true }).first()).toBeVisible();

  await expect(page.locator(".swd-pm")).toHaveCount(0);
  const link = page.getByRole("link", { name: "Karte öffnen" });
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  // The full map opens on the Spots tab, with the mode switch (2026-12-02).
  expect(href).toContain("mode=spots");
  expect(href).not.toContain("only=spots");
  expect(href).toMatch(/lat=-?\d/);
});

test("saved dark mode is applied before the results route renders", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("sw-theme", "dark"));
  await mockSearch(page);
  await page.goto("/search?q=Tarifa");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText("Valdevaqueros", { exact: true }).first()).toBeVisible();

  const pageBackground = await page.locator("html").evaluate((node) =>
    getComputedStyle(node).getPropertyValue("--sw-page").trim(),
  );
  expect(pageBackground.toLowerCase()).toBe("#0e1114");
});

test("search is the filled-action exception and loads no regions on the landing", async ({ page }, testInfo) => {
  // Desktop landing docks the inline SearchBar panel; mobile uses the separate
  // MobileSearchTrigger/Sheet, covered elsewhere.
  test.skip(testInfo.project.name.includes("mobile"), "Desktop hero search uses the inline panel");
  let regionCalls = 0;
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/regions") {
      regionCalls += 1;
      return route.fulfill({
        json: [
          { id: "r-tarifa", name: "Tarifa", country: "ES", spot_count: 9 },
          { id: "r-fehmarn", name: "Fehmarn", country: "DE", spot_count: 4 },
        ],
      });
    }
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: [], total: 0, version: "t-1" } });
    }
    if (url.pathname === "/spots/top" || url.pathname === "/spots") {
      return route.fulfill({ json: [] });
    }
    if (url.pathname === "/recommendations") {
      return route.fulfill({ json: catalogueSpots });
    }
    if (url.pathname === "/spots/live") return route.fulfill({ json: [] });
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");

  // The hero search entry is the landing's one filled affordance. Since
  // 2026-12-25 the map pill sits over the first spot row and drops on scroll
  // and the example pills under the bar are gone, so the region list is not
  // fetched on load.
  const heroSearch = page
    .locator("#landing-search")
    .getByRole("button", { name: "Jetzt suchen" });
  await expect(heroSearch).toBeVisible();
  await expect(page.getByRole("button", { name: "Filter" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Karte öffnen" })).toBeVisible();
  await expect(page.locator("#landing-search").getByRole("group", { name: "Zum Beispiel" })).toHaveCount(0);
  expect(regionCalls).toBe(0);

  await heroSearch.click();

  // Submitting is a bare lupe (2026-12-20), no filled "Suchen" button.
  const submit = page.getByTestId("search-panel").getByRole("button", { name: "Suchen", exact: true });
  await expect(submit).toBeVisible();
  await expect(submit.locator("svg")).toHaveCount(1);
  await expect(submit).not.toHaveText(/\S/);

  await page.keyboard.press("Escape");

  // No map on the landing any more: the pill leads to /map.
  await expect(page.locator(".swd-pm")).toHaveCount(0);
});
