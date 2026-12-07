import { expect, test } from "@playwright/test";

const spots = Array.from({ length: 36 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  slug: `spot-${index}`,
  name: `Spot ${index}`,
  region_id: null,
  region_name: "Testregion",
  region_country: "DE",
  location: { lat: 54 + index / 100, lon: 10 },
  sports: ["kitesurf"],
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
}));

test("spot list is paged: rows on page 1, 30 spots per page after it", async ({ page }) => {
  let catalogueCalls = 0;
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    // First paint is the bounded landing bundle; the 500-row catalogue is
    // fetched only once a list page is opened.
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: spots.slice(0, 24), total: spots.length, version: "t-1" } });
    }
    if (url.pathname === "/spots") {
      catalogueCalls += 1;
      expect(url.searchParams.get("limit")).toBe("500");
      return route.fulfill({ json: spots });
    }
    if (url.pathname === "/spots/top" || url.pathname === "/spots/live") {
      return route.fulfill({ json: [] });
    }
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  // Page 1 carries the discovery rows only, no spot list.
  const pager = page.getByRole("navigation", { name: "Seiten" });
  await pager.scrollIntoViewIfNeeded();
  await expect(pager.getByText("Seite 1 von 3")).toBeVisible();
  await expect(page.locator("p", { hasText: /^Spot 0$/ })).toHaveCount(0);

  await pager.getByRole("link", { name: "Seite 2" }).click();
  await expect(page).toHaveURL(/[?&]page=2/);
  await expect(page.getByRole("heading", { name: "Alle Spots" })).toBeVisible();
  await expect(page.locator("p", { hasText: /^Spot 29$/ })).toBeVisible();
  await expect(page.locator("p", { hasText: /^Spot 30$/ })).toHaveCount(0);
  // List pages show no rows and no map.
  await expect(page.locator("[data-recommendation-surface]")).toHaveCount(0);

  await page.getByRole("navigation", { name: "Seiten" }).getByRole("link", { name: "Seite 3" }).click();
  await expect(page.locator("p", { hasText: /^Spot 35$/ })).toBeVisible();
  await expect(page.locator("p", { hasText: /^Spot 29$/ })).toHaveCount(0);
  // One catalogue request serves every list page (and the embedded map).
  expect(catalogueCalls).toBe(1);

  // The browser's back button returns to the previous page.
  await page.goBack();
  await expect(page.locator("p", { hasText: /^Spot 29$/ })).toBeVisible();
});

test("hero search remains fully visible when opened after scrolling", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("mobile"), "Desktop hero search uses the inline panel");

  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: spots.slice(0, 24), total: spots.length, version: "t-1" } });
    }
    if (url.pathname === "/spots") return route.fulfill({ json: spots });
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  // Scrolled, but the bar is still below the header line: past it, the bar
  // has already folded into the header pill (see the fold test below).
  const sentinelBox = await page.locator("[data-landing-header-sentinel]").boundingBox();
  expect(sentinelBox).not.toBeNull();
  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), Math.max(0, sentinelBox!.y - 120));
  await page.locator("#landing-search").getByRole("button", { name: "Jetzt suchen" }).click();

  const stack = page.getByTestId("desktop-search-stack");
  const panel = page.getByTestId("desktop-search-panel");
  await expect(stack).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Region oder Spot suchen" })).toBeFocused();

  const box = await stack.boundingBox();
  const panelBox = await panel.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(panelBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(23);
  expect(panelBox!.y).toBeGreaterThanOrEqual(box!.y + 56 + 11);
  expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(viewport!.height - 23);
});

test("mobile search contains focus and returns it to its trigger", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes("mobile"), "Mobile search uses the full-screen sheet");

  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: spots.slice(0, 24), total: spots.length, version: "t-1" } });
    }
    if (url.pathname === "/spots") return route.fulfill({ json: spots });
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  const trigger = page.locator("#landing-search").getByRole("button", { name: "Jetzt suchen" });
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: "Suche" });
  const close = dialog.getByRole("button", { name: "Schließen" });
  await expect(close).toBeFocused();

  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Suchen", exact: true })).toBeFocused();

  await close.click();
  await expect(trigger).toBeFocused();
});

test("mobile hero search disappears at the header boundary", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes("mobile"), "Mobile search uses the disappearing hero trigger");

  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: spots.slice(0, 24), total: spots.length, version: "t-1" } });
    }
    if (url.pathname === "/spots") return route.fulfill({ json: spots });
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  const sentinel = page.locator("[data-landing-header-sentinel]");
  const trigger = page.locator("#landing-search").getByRole("button", { name: "Jetzt suchen" });
  const sentinelBox = await sentinel.boundingBox();
  expect(sentinelBox).not.toBeNull();

  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), Math.max(0, sentinelBox!.y - 86));
  await expect(trigger).toBeVisible();

  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), Math.max(0, sentinelBox!.y - 82));
  await expect(trigger).toBeHidden();
  const wordmark = page.locator("[data-landing-wordmark-glider]");
  await expect(wordmark).toHaveCSS("transform", "none");
  await expect(wordmark.locator(".wordmark").first()).toHaveCSS("font-size", "19px");

  // Mobile has no fold (desktop only since 2026-12-06): the header lupe fades
  // in and no temporary copy is ever created.
  await expect(page.getByRole("button", { name: "Suche öffnen" })).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-landing-search-fold-ghost]")).toHaveCount(0);
});

test("desktop hero search folds into the header pill", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("mobile"), "Desktop folds into the compact header pill");

  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: spots.slice(0, 24), total: spots.length, version: "t-1" } });
    }
    if (url.pathname === "/spots") return route.fulfill({ json: spots });
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  const heroTrigger = page.locator("#landing-search").getByRole("button", { name: "Jetzt suchen" });
  await expect(heroTrigger).toBeVisible();
  const sentinelBox = await page.locator("[data-landing-header-sentinel]").boundingBox();
  expect(sentinelBox).not.toBeNull();

  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), Math.max(0, sentinelBox!.y - 40));
  await expect(heroTrigger).toBeHidden();
  const headerPill = page.locator("header").getByRole("button", { name: "Suchen", exact: true });
  await expect(headerPill).toBeVisible();
  await expect(headerPill.locator("xpath=..")).toHaveCSS("opacity", "1");
  await expect(page.locator("[data-landing-search-fold-ghost]")).toHaveCount(0);
  // The pill's label only appears once the fold has landed.
  await expect(headerPill.locator("[data-fold-label]")).toHaveCSS("opacity", "1");

  // Back on the hero: the bar returns at once and the header pill unmounts.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(heroTrigger).toBeVisible();
  await expect(headerPill).toHaveCount(0);
});
