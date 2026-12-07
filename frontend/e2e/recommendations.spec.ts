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
    if (url.pathname === "/recommendations/regions") {
      return route.fulfill({ json: [{
        id: REGION_ID, slug: "sardinien", name: "Sardinien", country: "IT",
        description: null, center: { lat: 41.2, lon: 9.3 }, image: null,
        spot_count: 3, sports: ["kitesurf"], qualifying_spots: 2, qualifying_days: 4,
      }] });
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

test("landing renders all non-empty recommendation surfaces without scoring copy", async ({ page }) => {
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
  // The surfaces as the landing names them: the "now" row's own header is
  // hidden and carried by the section heading beside the filter icon.
  await expect(page.getByRole("heading", { name: "Aktuelle Top-Spots", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Für nächste Woche vormerken" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "World Class" })).toBeAttached();
  await expect(page.getByRole("heading", { name: "Eine Reise wert" })).toBeAttached();
  const markup = await page.locator("body").evaluate((node) => node.outerHTML.toLowerCase());
  for (const forbidden of ["top-match", "match-prozent", "rank_score", "gut_anteil", "weil du", "passt zu"]) {
    expect(markup).not.toContain(forbidden);
  }
  const cls = await page.evaluate(() => (
    window as Window & { __recommendationCls?: number }
  ).__recommendationCls ?? 0);
  expect(cls).toBeLessThan(0.1);
});

test("landing region row states spots and days as plain facts", async ({ page }) => {
  await mockPublicApi(page);
  await page.goto("/");
  const row = page.locator('[data-recommendation-surface="regions"]');
  await row.scrollIntoViewIfNeeded();
  await expect(row.getByRole("heading", { name: "Interessante Regionen der nächsten 10 Tage" })).toBeVisible();
  await expect(row.getByRole("link", { name: /Sardinien/ })).toHaveAttribute("href", "/region/sardinien");
  await expect(row.getByText("2 Spots mit Wind oder Welle an 4 Tagen")).toBeVisible();
});

test("editorial rows ask for one tier each, independent of the forecast", async ({ page }) => {
  const tiers: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/recommendations" && url.searchParams.get("tier")) {
      expect(url.searchParams.get("surface")).toBe("season");
      tiers.push(url.searchParams.get("tier") ?? "");
    }
  });
  await mockPublicApi(page);
  await page.goto("/");
  await page.locator('[data-recommendation-surface="worth_trip"]').scrollIntoViewIfNeeded();
  await expect.poll(() => [...new Set(tiers)].sort()).toEqual(["world_class", "worth_trip"]);
});

test("landing hides recommendation categories that cannot be loaded", async ({ page }) => {
  await mockPublicApi(page, ["now", "next_week"]);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "World Class" })).toBeAttached();
  await expect(page.getByRole("heading", { name: "Aktuelle Top-Spots", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Für nächste Woche vormerken" })).toHaveCount(0);
  await expect(page.getByText("Empfehlungen konnten nicht geladen werden.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Filter" })).toBeVisible();
});

test("landing filter grows out of its icon into the centre, without Land", async ({ page }, testInfo) => {
  await mockPublicApi(page);
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Filter" });
  await trigger.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 200);
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: "Filter" });
  await expect(dialog).toBeVisible();
  // Grows out of the icon (2026-12-06, before a plain fade): the resting
  // card carries the offset back to the icon's centre for its start and end.
  await expect(page.locator(".swd-modal")).toHaveAttribute("data-motion", "origin");
  await expect(dialog).toHaveCSS("transform", "none");
  const from = (await trigger.boundingBox())!;
  const offset = await dialog.evaluate((node) => {
    const card = node as HTMLElement;
    return {
      x: parseFloat(card.style.getPropertyValue("--swd-origin-x")),
      y: parseFloat(card.style.getPropertyValue("--swd-origin-y")),
      s: parseFloat(card.style.getPropertyValue("--swd-origin-s")),
    };
  });
  // Order: Reihenfolge → Sportart → Level; Land is gone.
  await expect(dialog.locator("legend")).toHaveText(["Reihenfolge", "Sportart", "Level"]);
  await expect(dialog.getByText("Land", { exact: true })).toHaveCount(0);

  // Centred in the visible screen, whatever the scroll position: the fixed
  // overlay is the visible area (it already excludes the scrollbar gutter).
  const area = (await page.locator(".swd-modal").boundingBox())!;
  const viewportHeight = page.viewportSize()!.height;
  const box = (await dialog.boundingBox())!;
  expect(area.height).toBe(viewportHeight);
  expect(Math.abs(box.x + box.width / 2 - (area.x + area.width / 2))).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - viewportHeight / 2)).toBeLessThan(2);
  expect(Math.abs(box.x + box.width / 2 + offset.x - (from.x + from.width / 2))).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 + offset.y - (from.y + from.height / 2))).toBeLessThan(2);
  expect(offset.s).toBeGreaterThan(0);
  expect(offset.s).toBeLessThan(0.3);

  await dialog.getByRole("button", { name: "A – Z" }).click();
  await expect(dialog.getByRole("button", { name: "A – Z" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: /Spots? zeigen|Fertig/ })).toBeVisible();

  const shots = path.join("test-results", "landing-filter");
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, `${testInfo.project.name}.png`) });

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger.locator("span")).toHaveText("1");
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
  const output = path.resolve(process.cwd(), "../.impeccable/review");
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
  await expect(map.locator(".swd-pm-modeswitch")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Karte öffnen/ })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sardinien", exact: true })).toBeVisible();
  await expect(page.locator(".swd-pm.is-embedded")).toHaveCount(0);
  const pill = page.locator("a.swd-pill-rise");
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute("href", /\/map\?.*only=spots/);
});
