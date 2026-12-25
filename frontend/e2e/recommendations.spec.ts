import { expect, test, type Page, type Route } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const REGION_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const spots = [
  ["11111111-1111-4111-8111-111111111111", "porto-pollo", "Porto Pollo", "freeride"],
  ["22222222-2222-4222-8222-222222222222", "chop-city", "Chop City", "big_air"],
  ["33333333-3333-4333-8333-333333333333", "laguna", "Laguna", "freestyle"],
].map(([id, slug, name, style], index) => ({
  id, slug, name,
  region_id: REGION_ID,
  region_name: "Sardinien",
  region_country: "IT",
  location: { lat: 41.1 + index / 10, lon: 9.2 + index / 10 },
  sports: ["kitesurf"],
  image: null,
  facing: 180,
  water_type: ["sea"],
  bottom_type: ["sand"],
  level: ["advanced"],
  water_character: ["chop"],
  style: [style],
  facilities: null,
  typical_wind_kt: 21,
  typical_wave_height_m: 0.7,
  wind_availability: null,
}));

const orders: Record<string, typeof spots> = {
  anonymous: spots,
  freeride: [spots[0], spots[2], spots[1]],
  bigair: [spots[1], spots[2], spots[0]],
};

function profileFrom(route: Route): keyof typeof orders {
  const cookie = route.request().headers()["cookie"] ?? "";
  if (cookie.includes("e2e-profile=freeride")) return "freeride";
  if (cookie.includes("e2e-profile=bigair")) return "bigair";
  return "anonymous";
}

async function mockPublicApi(page: Page, failingSurfaces: string[] = []) {
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, async (route) => {
    const url = new URL(route.request().url());
    const profile = profileFrom(route);
    if (url.pathname === "/recommendations") {
      const surface = url.searchParams.get("surface");
      if (surface && failingSurfaces.includes(surface)) {
        return route.fulfill({ status: 503, json: { detail: "temporarily unavailable" } });
      }
      const data = surface === "season" ? orders[profile].slice(1) : orders[profile];
      return route.fulfill({ json: data });
    }
    if (url.pathname === "/spots/landing/facets") {
      // Counts for the filter panel: one Wave spot only, so it narrows to 1.
      const style = url.searchParams.get("style");
      return route.fulfill({ json: {
        total: style === "wave_riding" ? 1 : 3,
        groups: {
          sport: { all: 3, kitesurf: 3, windsurf: 0, wing: 0, surf: 0 },
          level: { all: 3, beginner: 0, advanced: 3, expert: 0, competition: 0 },
          classification: { all: 3, world_class: 1, worth_trip: 2 },
          style: { all: 3, freeride: 1, freestyle: 1, big_air: 1, wave_riding: 1 },
        },
      } });
    }
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: orders[profile], total: orders[profile].length, version: "e2e" } });
    }
    if (url.pathname === "/spots") return route.fulfill({ json: orders[profile] });
    if (url.pathname === "/spots/version") return route.fulfill({ json: { version: "e2e" } });
    if (url.pathname === "/spots/top" || url.pathname === "/spots/live") return route.fulfill({ json: [] });
    if (url.pathname === "/regions/by-slug/sardinien") {
      return route.fulfill({ json: {
        id: REGION_ID, slug: "sardinien", name: "Sardinien", country: "IT",
        description: "Windspots an der Küste.", center: { lat: 41.2, lon: 9.3 },
        image: null, spot_count: 3, sports: ["kitesurf"],
      } });
    }
    if (url.pathname === "/regions") return route.fulfill({ json: [] });
    if (url.pathname === "/search") {
      return route.fulfill({ json: {
        resolved: "entities", treffer: 3, regionen: [],
        spots: orders[profile].map(({ id, slug, name, location, sports }) => ({
          id, slug, name, location, sports, distance_m: 1000,
        })),
      } });
    }
    if (url.pathname === "/account/me") {
      return profile === "anonymous"
        ? route.fulfill({ status: 401, json: { detail: "not authenticated" } })
        : route.fulfill({ json: { id: profile, email: `${profile}@example.com`, displayName: profile, preferences: {} } });
    }
    if (url.pathname === "/account/rider-profile/kitesurf") {
      return route.fulfill({ json: { sport: "kitesurf", level: "advanced", styleWeights: {}, preferredWaterCharacter: [], profileVersion: 1 } });
    }
    if (url.pathname === "/account/rider-profile") {
      return route.fulfill({ json: { weightKg: 78, homeLocation: null, maxTravelKm: null, travelMode: "trip", availability: [], minWaterTempC: null, excludedBottoms: [], profileVersion: 1 } });
    }
    if (url.pathname === "/account/gear") {
      return route.fulfill({ json: { items: [{ id: "kite", sport: "kitesurf", kind: "kite", size: 9, boardType: null, active: true, sortOrder: 0, profileVersion: 1 }] } });
    }
    if (url.pathname === "/events") return route.fulfill({ status: 202, json: { accepted: 1 } });
    return route.fulfill({ json: [] });
  });
}

// Phones carry short one-line titles (2026-12-26); desktop keeps the full ones.
const nextWeekTitle = (mobile: boolean) => (mobile ? "Nächste Woche" : "Für nächste Woche vormerken");
const seasonTitle = (mobile: boolean) => (mobile ? "Saisonale Spots" : "Saisonale Spot-Auswahl");
const isMobile = (name: string) => name.includes("mobile");

test("landing renders all non-empty recommendation surfaces without scoring copy", async ({ page }, testInfo) => {
  const mobile = isMobile(testInfo.project.name);
  await page.addInitScript(() => {
    (window as Window & { __recommendationCls?: number }).__recommendationCls = 0;
    new PerformanceObserver((entries) => {
      for (const entry of entries.getEntries()) {
        const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
        if (!shift.hadRecentInput) {
          const target = window as Window & { __recommendationCls?: number };
          target.__recommendationCls = (target.__recommendationCls ?? 0) + shift.value;
        }
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await mockPublicApi(page);
  await page.goto("/");
  // The three surfaces as the landing names them: the "now" row's own header is
  // hidden and carried by the section heading beside the filter icon.
  await expect(page.getByRole("heading", { name: "Aktuelle Topspots", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: nextWeekTitle(mobile), exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: seasonTitle(mobile), exact: true })).toBeVisible();
  const markup = await page.locator("body").evaluate((node) => node.outerHTML.toLowerCase());
  for (const forbidden of ["top-match", "match-prozent", "rank_score", "gut_anteil", "weil du", "passt zu"]) {
    expect(markup).not.toContain(forbidden);
  }
  const cls = await page.evaluate(() => (
    window as Window & { __recommendationCls?: number }
  ).__recommendationCls ?? 0);
  expect(cls).toBeLessThan(0.1);
});

test("landing hides recommendation categories that cannot be loaded", async ({ page }, testInfo) => {
  const mobile = isMobile(testInfo.project.name);
  await mockPublicApi(page, ["now", "next_week"]);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: seasonTitle(mobile), exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Aktuelle Topspots", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: nextWeekTitle(mobile), exact: true })).toHaveCount(0);
  await expect(page.getByText("Empfehlungen konnten nicht geladen werden.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Filter" })).toBeVisible();
});

test("landing filter slides in as layers with live counts; order rolls out beside it", async ({ page }, testInfo) => {
  await mockPublicApi(page);
  await page.goto("/");
  const desktop = !testInfo.project.name.includes("mobile");
  const trigger = page.getByRole("button", { name: "Filter" });
  await trigger.scrollIntoViewIfNeeded();

  // Desktop: order rolls out next to the filter icon. Phone: it is the
  // panel's first row instead (2026-12-26), so the row header stays short.
  if (desktop) {
    const sort = page.getByRole("button", { name: "Reihenfolge: Empfohlen, ändern" });
    await sort.click();
    const order = page.getByRole("group", { name: "Reihenfolge" });
    await expect(order.getByRole("button", { name: "Empfohlen" })).toHaveAttribute("aria-pressed", "true");
    await order.getByRole("button", { name: "A–Z" }).click();
    await expect(page.getByRole("button", { name: "Reihenfolge: A–Z, ändern" })).toBeFocused();
  } else {
    await expect(page.getByRole("button", { name: /^Reihenfolge:/ })).toHaveCount(0);
  }

  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Filter" });
  await expect(dialog).toBeVisible();
  // Desktop: panel from the right edge; phone: sheet from the bottom.
  await expect(page.locator(".swd-modal")).toHaveAttribute("data-motion", desktop ? "drawer" : "sheet");
  await expect(dialog).toHaveCSS("transform", "none");
  const box = (await dialog.boundingBox())!;
  // The fixed overlay is the visible area (it already excludes the scrollbar gutter).
  const area = (await page.locator(".swd-modal").boundingBox())!;
  if (desktop) expect(Math.abs(box.x + box.width - (area.x + area.width))).toBeLessThan(2);
  else expect(Math.abs(box.y + box.height - (area.y + area.height))).toBeLessThan(2);

  // Layers: (phone: Reihenfolge →) Sportart → Level → Einordnung → Stil; no Land.
  const rows = ["Sportart", "Level", "Einordnung", "Stil"];
  if (desktop) {
    await expect(dialog.locator("[data-filter-row]")).toHaveCount(4);
    await expect(dialog.locator("[data-filter-row] > span:first-child")).toHaveText(rows);
    await expect(dialog.getByText("Reihenfolge")).toHaveCount(0);
  } else {
    await expect(dialog.locator("[data-filter-row]")).toHaveCount(5);
    await expect(dialog.locator("[data-filter-row] > span:first-child")).toHaveText(["Reihenfolge", ...rows]);
    const sortRow = dialog.locator('[data-filter-row="sort"]');
    await expect(sortRow).toContainText("Empfohlen");
    await sortRow.click();
    await dialog.getByRole("radio", { name: "A–Z" }).click();
    await expect(sortRow).toContainText("A–Z");
    await expect(sortRow).toBeFocused();
  }
  await expect(dialog.getByText("Land", { exact: true })).toHaveCount(0);

  // A group opens as its own layer with counts; empty options are disabled.
  await dialog.locator('[data-filter-row="sport"]').click();
  await expect(dialog.getByRole("radio", { name: /Windsurfen/ })).toBeDisabled();
  await dialog.getByRole("button", { name: "Zurück: Sportart" }).click();
  await dialog.locator('[data-filter-row="style"]').click();
  await expect(dialog.getByRole("radio", { name: /Wave/ })).toContainText("1");
  await dialog.getByRole("radio", { name: /Wave/ }).click();
  await expect(dialog.locator('[data-filter-row="style"]')).toContainText("Wave");
  await expect(dialog.locator('[data-filter-row="style"]')).toBeFocused();
  await expect(dialog.getByRole("button", { name: "1 Spot zeigen" })).toBeVisible();

  const shots = path.join("test-results", "landing-filter");
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${testInfo.project.name}.png`) });

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  // The badge counts filters only, not the order.
  await expect(trigger.locator("span")).toHaveText("1");
});

test("the phone filter sheet closes when dragged down by its top", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes("mobile"), "The sheet only exists on phones");
  await mockPublicApi(page);
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Filter" });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Filter" });
  await expect(dialog).toHaveCSS("transform", "none");

  // A short pull springs back; a long one lets the sheet go.
  const title = (await dialog.getByRole("heading", { name: "Filter" }).boundingBox())!;
  const x = title.x + title.width + 40;
  const y = title.y + title.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(dialog).toHaveCSS("transform", "none");
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 220, { steps: 8 });
  await page.mouse.up();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("a rider profile switch changes the server search order", async ({ page }) => {
  await mockPublicApi(page);
  await page.context().addCookies([{ name: "e2e-profile", value: "freeride", domain: "127.0.0.1", path: "/" }]);
  await page.goto("/search?q=Sardinien&sport=kitesurf");
  await expect(page.locator("main p.font-semibold").first()).toHaveText("Porto Pollo");

  await page.context().addCookies([{ name: "e2e-profile", value: "bigair", domain: "127.0.0.1", path: "/" }]);
  await page.reload();
  await expect(page.locator("main p.font-semibold").first()).toHaveText("Chop City");
});

test("captures anonymous and two rider orders for the same region", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("mobile"), "One desktop evidence set is sufficient");
  await mockPublicApi(page);
  const output = path.resolve(process.cwd(), "../.local-only/review");
  mkdirSync(output, { recursive: true });
  for (const profile of ["anonymous", "freeride", "bigair"] as const) {
    if (profile === "anonymous") await page.context().clearCookies();
    else await page.context().addCookies([{ name: "e2e-profile", value: profile, domain: "127.0.0.1", path: "/" }]);
    await page.goto("/region/sardinien");
    const heading = page.getByRole("heading", { name: "Spot-Auswahl in Sardinien" });
    await expect(heading).toBeVisible();
    const surface = page.locator('[data-recommendation-surface="region"]');
    await surface.scrollIntoViewIfNeeded();
    await page.waitForTimeout(450);
    await surface.screenshot({ path: path.join(output, `phase-d-region-${profile}.png`) });
  }
});

test("region page: spot map beside the lede on desktop, a map pill on phones", async ({ page }) => {
  await mockPublicApi(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/region/sardinien");
  // Desktop (2026-12-07): the region's spot map stands beside the lede,
  // Spots only — no Spots|Wind|Wellen switch — and there is no pill.
  const map = page.locator(".swd-pm.is-embedded");
  await expect(map).toBeVisible();
  await expect(map.locator(".swd-island-toggle")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Karte öffnen/ })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sardinien", exact: true })).toBeVisible();
  await expect(page.locator(".swd-pm.is-embedded")).toHaveCount(0);
  const pill = page.locator("a.swd-pill-rise");
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute("href", /\/map\?.*only=spots/);
});
