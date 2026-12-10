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

test("all spots expand in place without a second catalogue request or scroll reset", async ({ page }) => {
  let catalogueCalls = 0;
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    // First paint is the bounded landing bundle; the 500-row catalogue is
    // fetched only once the visitor asks to browse all.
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
  await expect(page.locator("p", { hasText: /^Spot 19$/ })).toBeVisible();
  await expect(page.locator("p", { hasText: /^Spot 20$/ })).toHaveCount(0);

  const button = page.getByRole("button", { name: "Alle Spots anzeigen" });
  await button.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  await button.click();

  await expect(page.locator("p", { hasText: /^Spot 35$/ })).toBeVisible();
  const after = await page.evaluate(() => window.scrollY);
  expect(after).toBeGreaterThan(before - 50);
  expect(catalogueCalls).toBe(1);
});

test("hero search rebuilds the page with the field on top when opened after scrolling", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("mobile"), "Desktop: opened from the hero bar after scrolling");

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
  await page.evaluate(() => window.scrollTo(0, window.innerHeight * 0.42));
  await page.locator("#landing-search").getByRole("button", { name: "Spot suchen oder Trip planen" }).click();

  const search = page.getByRole("dialog", { name: "Suche" });
  const field = search.getByRole("searchbox", { name: "Welcher Spot?" });
  await expect(field).toBeFocused();
  // The field settles at the top of the rebuilt page, the switches below it.
  await expect.poll(async () => (await field.boundingBox())?.y ?? -1).toBeLessThan(160);
  const box = await field.boundingBox();
  const toggle = await search.getByRole("button", { name: "Trip planen" }).boundingBox();
  expect(box).not.toBeNull();
  expect(toggle).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(toggle!.y).toBeGreaterThan(box!.y + box!.height);

  // Typing lists the named spot; the list carries no extra captions.
  await field.fill(spots[0].name);
  await expect(search.getByRole("button", { name: new RegExp(spots[0].name) }).first()).toBeVisible();
});

test("mobile search contains focus and returns it to its trigger", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes("mobile"), "Mobile: the hero bar opens the page-wide search");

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
  const trigger = page.locator("#landing-search").getByRole("button", { name: "Spot suchen oder Trip planen" });
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: "Suche" });
  const close = dialog.getByRole("button", { name: "Schließen" });
  await expect(dialog.getByRole("searchbox", { name: "Welcher Spot?" })).toBeFocused();

  // Focus stays inside: back from the field to the close control, then it
  // wraps to the last control of the page.
  await page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Trip planen" })).toBeFocused();

  await close.click();
  await expect(dialog).toHaveCount(0);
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
  const trigger = page.locator("#landing-search").getByRole("button", { name: "Spot suchen oder Trip planen" });
  const sentinelBox = await sentinel.boundingBox();
  expect(sentinelBox).not.toBeNull();

  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), Math.max(0, sentinelBox!.y - 86));
  await expect(trigger).toBeVisible();

  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), Math.max(0, sentinelBox!.y - 82));
  await expect(trigger).toBeHidden();
  const wordmark = page.locator("[data-landing-wordmark-glider]");
  await expect(wordmark).toHaveCSS("transform", "none");
  await expect(wordmark.locator(".wordmark").first()).toHaveCSS("font-size", "19px");
});
