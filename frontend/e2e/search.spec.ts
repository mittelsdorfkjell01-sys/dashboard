import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const result = {
  resolved: "entities",
  regionen: [],
  spots: [
    {
      id: "s1",
      slug: "laboe",
      name: "Laboe",
      location: { lat: 54.4, lon: 10.2 },
      sports: ["windsurf"],
      score: 0.82,
    },
  ],
  treffer: 1,
};

const catalogueSpot = {
  id: "s1",
  slug: "laboe",
  name: "Laboe",
  region_id: null,
  region_name: "Kieler Bucht",
  region_country: "DE",
  location: { lat: 54.4, lon: 10.2 },
  sports: ["windsurf"],
  water_type: [],
  bottom_type: [],
  level: [],
  water_character: [],
  style: [],
  facilities: null,
  status: "published",
  facing: null,
  image: null,
  typical_wind_kt: null,
  typical_wave_height_m: null,
  wind_availability: null,
};

async function mockSearchDependencies(page: Page) {
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/(?:spots|regions|live)(?:\/|\?|$)/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/spots/landing") {
      return route.fulfill({ json: { spots: [], total: 0, version: "test" } });
    }
    if (path === "/spots/version") {
      return route.fulfill({ json: { version: "test", origins_mixed: false } });
    }
    if (path === "/spots") return route.fulfill({ json: [catalogueSpot] });
    return route.fulfill({ json: [] });
  });
}

test("search forwards a week range and renders an accessible result", async ({ page }) => {
  await mockSearchDependencies(page);
  let requestedWeeks: string | null = null;
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/search/, (route) => {
    requestedWeeks = new URL(route.request().url()).searchParams.get("weeks");
    return route.fulfill({ json: result });
  });

  await page.goto("/search?q=Laboe&weeks=3-4");
  await expect(page.getByRole("link", { name: /Laboe/ })).toBeVisible();
  expect(requestedWeeks).toBe("3-4");
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(
    accessibility.violations.filter((item) => ["serious", "critical"].includes(item.impact ?? "")),
  ).toEqual([]);
});

test("search forwards a selected month", async ({ page }) => {
  await mockSearchDependencies(page);
  let requestedMonth: string | null = null;
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/search/, (route) => {
    requestedMonth = new URL(route.request().url()).searchParams.get("month");
    return route.fulfill({ json: result });
  });

  await page.goto("/search?q=Laboe&month=7");
  await expect(page.getByRole("link", { name: /Laboe/ })).toBeVisible();
  // The redesigned results page names the search in its header bar, not in a
  // separate "Aktive Suche" status line; what matters here is the request.
  expect(requestedMonth).toBe("7");
});

test("search recovers after an API error", async ({ page }) => {
  await mockSearchDependencies(page);
  let attempts = 0;
  let recover = false;
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/search/, (route) => {
    attempts += 1;
    return recover
      ? route.fulfill({ json: result })
      : route.fulfill({ status: 503, json: { detail: "temporarily unavailable" } });
  });

  await page.goto("/search?q=Laboe&weeks=3-4");
  await expect(page.getByRole("alert")).toBeVisible();
  recover = true;
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByRole("link", { name: /Laboe/ })).toBeVisible();
  expect(attempts).toBeGreaterThanOrEqual(2);
});

test("results switch between the tiles and the region view with wind months", async ({ page }) => {
  const cat = [
    { ...catalogueSpot, id: "s1", slug: "laboe", name: "Laboe", region_name: "Kieler Bucht" },
    { ...catalogueSpot, id: "s2", slug: "heidkate", name: "Heidkate", region_name: "Kieler Bucht" },
    { ...catalogueSpot, id: "s3", slug: "wulfen", name: "Wulfen", region_name: "Fehmarn" },
  ];
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/(?:spots|regions|live)(?:\/|\?|$)/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/spots/version") return route.fulfill({ json: { version: "test", origins_mixed: false } });
    if (path === "/spots/landing") return route.fulfill({ json: { spots: [], total: 0, version: "test" } });
    if (path === "/spots") return route.fulfill({ json: cat });
    const clim = path.match(/^\/spots\/(s\d)\/wind-climatology$/);
    if (clim) {
      const base = { s1: 20, s2: 30, s3: 10 }[clim[1] as "s1" | "s2" | "s3"];
      const sections = Array.from({ length: 48 }, (_, t) => ({
        month: Math.floor(t / 4) + 1, section: t + 1, day_start: 1, day_end: 7, date_label: "", calendar_days: 7, daylight_hours: 12,
        windows: {
          "10_15": { hours: 0, percent: 20, hours_per_day: 2 },
          "15_20": { hours: 0, percent: base, hours_per_day: 2 },
          "20_30": { hours: 0, percent: 5, hours_per_day: 1 },
          "30_plus": { hours: 0, percent: 0, hours_per_day: 0 },
        },
      }));
      return route.fulfill({ json: { status: "ready", period: { start_year: 2005, end_year: 2024 }, sections } });
    }
    return route.fulfill({ json: [] });
  });
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/search/, (route) =>
    route.fulfill({ json: { resolved: "entities", regionen: [], spots: cat.map((s) => ({ id: s.id, slug: s.slug, name: s.name, location: s.location, sports: s.sports, score: 0.8 })), treffer: 3 } }),
  );

  await page.goto("/search?q=Kiel&month=6");
  const tabs = page.getByRole("tablist", { name: "Ergebnis-Ansicht" });
  await expect(tabs.getByRole("tab", { name: "Übersicht" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("link", { name: /Laboe/ }).first()).toBeVisible();
  // "Treffer" is the breadcrumb's last step, not a heading over the tiles.
  await expect(page.getByRole("heading", { level: 1, name: "Treffer", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Treffer", exact: true })).toHaveCount(0);

  await tabs.getByRole("tab", { name: "Nach Region" }).click();
  await expect(page).toHaveURL(/view=regionen/);
  await expect(page.getByRole("heading", { name: "Kieler Bucht" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Fehmarn" })).toBeVisible();
  // Juni share at ≥15 kn: Heidkate 30+5 = 35 %, sorted first in its region.
  const kiel = page.getByRole("region", { name: "Kieler Bucht" });
  await expect(kiel.getByRole("link").first()).toContainText("Heidkate");
  await expect(kiel).toContainText("35 %");
  // The place is the last breadcrumb, not a "Results for" heading.
  await expect(page.getByRole("heading", { level: 1, name: "Kiel" })).toBeVisible();
  await expect(page.getByText(/Gespeicherte Suchergebnisse/)).toHaveCount(0);
  // The wind window is a dropdown; the explanation sits on Daten & Fragen.
  await expect(page.getByRole("combobox", { name: "Windfenster" })).toHaveValue("15");
  await expect(page.getByRole("link", { name: "Erklärung unter Daten & Fragen" })).toHaveAttribute("href", "/fragen#windmonate-suche");
  await expect(page.getByText(/Farbtiefe/)).toHaveCount(0);
  // A tap on a month picks it for the whole list; the sort label follows.
  await kiel.getByRole("button", { name: /^Januar:/ }).first().click();
  await expect(kiel.getByRole("button", { name: /^Januar:/ }).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Sortieren" }).getByRole("button", { name: "Januar-Wind" })).toBeVisible();

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations.filter((item) => ["serious", "critical"].includes(item.impact ?? ""))).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  if (process.env.RESULTS_SHOTS) await page.screenshot({ path: `${process.env.RESULTS_SHOTS}/regionen-${test.info().project.name}.png`, fullPage: true });

  await tabs.getByRole("tab", { name: "Übersicht" }).click();
  await expect(page).not.toHaveURL(/view=regionen/);
  await expect(page.getByRole("link", { name: /Laboe/ }).first()).toBeVisible();
});

/** Six spots around Laboe, `distance_m` from the searched point/spot. */
const neighbourhood = [
  { id: "s1", slug: "laboe", name: "Laboe", distance_m: 0, location: { lat: 54.41, lon: 10.22 } },
  { id: "s2", slug: "stein", name: "Stein", distance_m: 4000, location: { lat: 54.42, lon: 10.27 } },
  { id: "s3", slug: "schilksee", name: "Schilksee", distance_m: 9000, location: { lat: 54.43, lon: 10.17 } },
  { id: "s4", slug: "heidkate", name: "Heidkate", distance_m: 7000, location: { lat: 54.44, lon: 10.32 } },
  { id: "s5", slug: "falckenstein", name: "Falckenstein", distance_m: 6000, location: { lat: 54.40, lon: 10.19 } },
  { id: "s6", slug: "kalifornien", name: "Kalifornien", distance_m: 12000, location: { lat: 54.43, lon: 10.38 } },
].map((s) => ({ ...s, sports: ["windsurf"] }));

async function mockNeighbourhood(page: Page, search: object) {
  const cat = neighbourhood.map((s) => ({ ...catalogueSpot, id: s.id, slug: s.slug, name: s.name, location: s.location }));
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/(?:spots|regions|live|recommendations)(?:\/|\?|$)/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/spots/version") return route.fulfill({ json: { version: "test", origins_mixed: false } });
    if (path === "/spots/landing") return route.fulfill({ json: { spots: [], total: 0, version: "test" } });
    if (path === "/spots") return route.fulfill({ json: cat });
    if (/^\/spots\/s\d\/similar$/.test(path)) {
      return route.fulfill({ json: { results: [{ id: "s9", name: "Wulfen", sports: ["windsurf"], region: "Fehmarn" }] } });
    }
    return route.fulfill({ json: [] });
  });
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/search/, (route) => route.fulfill({ json: search }));
}

test("a direct hit leads alone, zooms the map in and the neighbourhood moves to Weitere Spots", async ({ page }) => {
  await mockNeighbourhood(page, {
    resolved: "entities",
    regionen: [],
    spots: neighbourhood.map((s, i) => (i === 0 ? { ...s, direct_hit: true } : s)),
    treffer: neighbourhood.length,
  });
  await page.goto("/search?q=Laboe");

  const matches = page.getByRole("region", { name: "Treffer", exact: true });
  await expect(matches.getByRole("link", { name: /Laboe/ })).toBeVisible();
  await expect(matches.getByRole("link")).toHaveCount(1);
  // The breadcrumb names the row; no big heading but "Weitere Spots".
  await expect(page.getByRole("heading", { level: 1, name: "Treffer", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 }).filter({ hasText: /Treffer|Topspots|Auf der Karte|Die Spots/ })).toHaveCount(0);
  const more = page.getByRole("region", { name: "Weitere Spots" });
  // Nearest first, then the comparable profile.
  await expect(more.getByRole("link")).toHaveText([/Stein/, /Falckenstein/, /Heidkate/, /Schilksee/, /Kalifornien/, /Wulfen/]);
  // The map stands right on the spot.
  await expect(page.locator('a[href^="/map?"]')).toHaveAttribute("href", /lat=54\.41000&lon=10\.22000&z=15\.00$/);
  if (process.env.RESULTS_SHOTS) {
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${process.env.RESULTS_SHOTS}/direct-hit-${test.info().project.name}.png`, fullPage: true });
  }
});

test("a place search leads with the four nearest spots", async ({ page }) => {
  await mockNeighbourhood(page, {
    resolved: "point",
    regionen: [],
    // Server order is by score, not distance.
    spots: [...neighbourhood].reverse(),
    treffer: neighbourhood.length,
    geocode: { type: "point", name: "Kiel" },
  });
  await page.goto("/search?q=Kiel");

  const matches = page.getByRole("region", { name: "Treffer", exact: true });
  await expect(matches.getByRole("link")).toHaveText([/Laboe/, /Stein/, /Falckenstein/, /Heidkate/]);
  const more = page.getByRole("region", { name: "Weitere Spots" });
  await expect(more.getByRole("link")).toHaveText([/Schilksee/, /Kalifornien/, /Wulfen/]);
});
