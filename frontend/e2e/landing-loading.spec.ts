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

test("the spot list pages through numbered pages one bounded request per page", async ({ page }, testInfo) => {
  // Since 2026-12-07 the "Alle Spots" list pages with numbers (no more
  // "Alle Spots anzeigen" expanding the 500-row catalogue in place): page 1 is
  // the bounded landing bundle, every further page is its own small request.
  const pageRequests: string[] = [];
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots/landing") {
      const requested = Number(url.searchParams.get("page") ?? "1");
      if (requested > 1) {
        pageRequests.push(url.search);
        return route.fulfill({
          json: { spots: spots.slice(24), total: spots.length, page: requested, page_size: 24, version: "t-1" },
        });
      }
      return route.fulfill({ json: { spots: spots.slice(0, 24), total: spots.length, version: "t-1" } });
    }
    // The search bar may warm its own spot index on idle; that is not
    // the list's paging and is not counted here.
    if (url.pathname === "/spots") return route.fulfill({ json: spots });
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  await expect(page.locator("p", { hasText: /^Spot 23$/ })).toBeVisible();
  await expect(page.locator("p", { hasText: /^Spot 24$/ })).toHaveCount(0);

  const pages = page.getByRole("navigation", { name: "Seiten der Spotliste" });
  await expect(pages.getByRole("button", { name: "Seite 1" })).toHaveAttribute("aria-current", "page");
  await pages.getByRole("button", { name: "Seite 2" }).click();

  await expect(page.locator("p", { hasText: /^Spot 35$/ })).toBeVisible();
  await expect(page.locator("p", { hasText: /^Spot 23$/ })).toHaveCount(0);
  await expect(pages.getByRole("button", { name: "Seite 2" })).toHaveAttribute("aria-current", "page");
  expect(pageRequests).toHaveLength(1);
  expect(new URLSearchParams(pageRequests[0]).get("page")).toBe("2");
  // From page 2 on the landing is the list alone (2026-12-27): no hero, no
  // recommendation rows, the header docked, the list heading at the top, so
  // scrolling up stops at the list instead of reaching the hero again.
  const heading = page.getByRole("heading", { name: "Alle Spots entdecken", exact: true });
  await expect(heading).toBeInViewport();
  await expect(page.locator(".landing-hero")).toHaveCount(0);
  await expect(page.locator("#landing-search")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  if (testInfo.project.name.includes("mobile")) {
    await expect(page.getByRole("button", { name: "Suche öffnen" })).toHaveCSS("opacity", "1");
  } else {
    await expect(page.locator("header").getByRole("button", { name: "Suchen", exact: true })).toBeVisible();
  }
  await expect(page.locator("[data-landing-wordmark-glider]")).toHaveCSS("transform", "none");

  // Back to page 1: the landing again, from the top with its hero.
  await pages.getByRole("button", { name: "Seite 1" }).click();
  await expect(page.locator(".landing-hero")).toHaveCount(1);
  await expect(page.locator("p", { hasText: /^Spot 23$/ })).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator("#landing-search").getByRole("button", { name: "Jetzt suchen" })).toBeVisible();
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

  // The panel grows out of the bar (same top edge) and stays on screen.
  const panel = page.getByTestId("search-panel");
  await expect(panel).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Spots, Regionen oder Orte" })).toBeFocused();
  // One field, no tabs (Entdecken removed 2026-12-20).
  await expect(panel.getByRole("tab")).toHaveCount(0);

  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  await expect.poll(async () => {
    const box = await panel.boundingBox();
    return box ? box.y >= 0 && box.y + box.height <= viewport!.height : false;
  }).toBe(true);
});

test("the page behind an open search does not scroll", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("mobile"), "The phone sheet covers the whole page");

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
  await expect(page.locator("p", { hasText: /^Spot 23$/ })).toBeAttached();
  const viewport = page.viewportSize()!;
  const settledScroll = async () => {
    let last = -1;
    await expect.poll(async () => {
      const now = await page.evaluate(() => Math.round(window.scrollY));
      const still = now === last;
      last = now;
      return still;
    }, { intervals: [250] }).toBe(true);
    return last;
  };
  // At the top, and scrolled down by wheel (there the bar has folded into the
  // header pill, which opens the same panel).
  for (const scrollBy of [0, 700]) {
    await page.mouse.move(viewport.width / 2, viewport.height - 40);
    if (scrollBy) await page.mouse.wheel(0, scrollBy);
    const start = await settledScroll();
    if (scrollBy) expect(start).toBeGreaterThan(300);
    // Scrolled, the bar has docked into the header as its "Suchen" pill.
    const trigger = scrollBy
      ? page.getByRole("banner").getByRole("button", { name: "Suchen", exact: true })
      : page.locator("#landing-search").getByRole("button", { name: "Jetzt suchen", exact: true });
    await trigger.click();
    await expect(page.getByTestId("search-panel")).toBeVisible();
    expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(start);
    // The wheel over the dimmed backdrop, beside the panel, both ways.
    await page.mouse.move(12, viewport.height - 12);
    for (const delta of [600, -600, 600]) await page.mouse.wheel(0, delta);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(start);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("search-panel-root")).toHaveCount(0);
    expect(await settledScroll()).toBe(start);
  }
});

test("mobile search closes on Escape and returns focus to its trigger", async ({ page }, testInfo) => {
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
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Spots, Regionen oder Orte" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("search-panel-root")).toHaveCount(0);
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

  // The hero pill has morphed into the lupe on the way; the lupe takes over.
  await expect(page.getByRole("button", { name: "Suche öffnen" })).toHaveCSS("opacity", "1");
});

test("desktop hero search hands over to the header pill", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes("mobile"), "Desktop lands on the compact header pill");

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
  await expect(headerPill.locator("[data-fold-label]")).toHaveCSS("opacity", "1");

  // Back on the hero: the bar returns at once and the header pill unmounts.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(heroTrigger).toBeVisible();
  await expect(headerPill).toHaveCount(0);
});

async function mockLanding(page: import("@playwright/test").Page) {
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
}

test("hero search morphs into the header with the scroll and stays clickable", async ({ page }, testInfo) => {
  // Scroll-Morph (2026-12-25): over the last 240px (140 until 2026-12-26) before the header line the
  // real hero trigger narrows and rises with the finger, then hands over.
  await mockLanding(page);
  await page.goto("/");
  const trigger = page.locator("#landing-search").getByRole("button", { name: "Jetzt suchen" });
  await expect(trigger).toBeVisible();
  const rest = await trigger.boundingBox();
  const sentinelBox = await page.locator("[data-landing-header-sentinel]").boundingBox();
  expect(rest).not.toBeNull();
  expect(sentinelBox).not.toBeNull();

  // Half way through the adaptive range: the morph spans at most 240px and
  // never more than the distance from rest to the header line (84px), so a
  // short phone hero morphs over a shorter stretch.
  const range = Math.max(1, Math.min(240, sentinelBox!.y - 84));
  const midScroll = Math.max(0, sentinelBox!.y - (84 + range / 2));
  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), midScroll);
  await expect.poll(async () => (await trigger.boundingBox())?.width ?? 0).toBeLessThan(rest!.width - 20);
  const mid = await trigger.boundingBox();
  expect(mid!.height).toBeLessThan(rest!.height);
  // Lifted out of the flow but still in its slot (2026-12-27): the page's
  // scroll carries it, a transform adds the way to the header.
  await expect(trigger).toHaveCSS("position", "absolute");
  await expect(trigger).not.toHaveCSS("transform", "none");
  // The wordmark rides the same progress: scaled, not at its hero centre.
  await expect(page.locator("[data-landing-wordmark-glider]")).not.toHaveCSS("transform", "none");

  // Back at the top the trigger is the plain in-flow bar again.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(trigger).toHaveCSS("position", "relative");
  await expect.poll(async () => Math.round((await trigger.boundingBox())?.width ?? 0)).toBe(Math.round(rest!.width));

  if (!testInfo.project.name.includes("mobile")) {
    // Clickable mid-morph: the panel opens from the moving bar.
    await page.evaluate((scrollY) => window.scrollTo(0, scrollY), midScroll);
    await trigger.click();
    await expect(page.getByTestId("search-panel")).toBeVisible();
  }
});

test("map pill sits over the first spot row, then drops to the bottom without a shadow", async ({ page }, testInfo) => {
  await mockLanding(page);
  await page.goto("/");
  const pill = page.locator("[data-landing-map-pill]");
  await expect(pill).toHaveCount(1);
  await expect(pill).toHaveAttribute("data-landing-map-pill", "rest");
  await expect(pill).toHaveAttribute("href", /\/map/);
  await expect(pill).toHaveCSS("box-shadow", "none");
  const restBox = await pill.boundingBox();
  const viewport = page.viewportSize()!;
  expect(restBox).not.toBeNull();
  if (testInfo.project.name.includes("mobile")) {
    // Phones (2026-12-27): the bare round disc in the middle of the heading
    // line; the filter keeps the right edge.
    expect(Math.round(restBox!.width)).toBe(44);
    expect(Math.abs(restBox!.x + restBox!.width / 2 - viewport.width / 2)).toBeLessThan(2);
    const filter = (await page.getByRole("button", { name: "Filter" }).boundingBox())!;
    expect(filter.x + filter.width).toBeGreaterThan(viewport.width - 24);
  } else {
    // Desktop: the full pill, centred in the heading line.
    const row = await pill.locator("xpath=ancestor::div[contains(@class,'mb-6')][1]").boundingBox();
    expect(row).not.toBeNull();
    expect(Math.abs(restBox!.x + restBox!.width / 2 - (row!.x + row!.width / 2))).toBeLessThan(2);
    await expect(pill).toContainText("Karte");
  }
  // In the heading line of the first row: level with the filter button.
  const filterBox = await page.getByRole("button", { name: "Filter" }).boundingBox();
  expect(filterBox).not.toBeNull();
  expect(Math.abs(restBox!.y + restBox!.height / 2 - (filterBox!.y + filterBox!.height / 2))).toBeLessThan(4);

  await page.evaluate(() => window.scrollTo(0, 200));
  await expect(pill).toHaveAttribute("data-landing-map-pill", "dropped");
  await expect.poll(async () => {
    const box = await pill.boundingBox();
    return box ? Math.round(viewport.height - (box.y + box.height)) : -1;
  }).toBeGreaterThanOrEqual(24);
  await expect.poll(async () => {
    const box = await pill.boundingBox();
    return box ? Math.round(viewport.height - (box.y + box.height)) : -1;
  }).toBeLessThan(60);
  await expect(pill).toContainText("Karte");
  await expect.poll(async () => Math.round((await pill.boundingBox())?.width ?? 0)).toBeGreaterThan(60);
  await expect(pill).toHaveCSS("box-shadow", "none");

  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(pill).toHaveAttribute("data-landing-map-pill", "rest");
});

test("back from a spot returns to the same catalogue page and scroll position", async ({ page }) => {
  // 60 spots: the bundle carries 24, then pages of 24 (2026-12-10: the back
  // arrow must return to the landing page as it was left, not to the top).
  const catalogue = Array.from({ length: 60 }, (_, index) => ({ ...spots[index % spots.length], id: `00000000-0000-4000-9000-${String(index).padStart(12, "0")}`, slug: `spot-${index}`, name: `Spot ${index}` }));
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots/landing") {
      const pageNo = Number(url.searchParams.get("page") ?? 1);
      const start = pageNo === 1 ? 0 : 24 + (pageNo - 2) * 24;
      return route.fulfill({ json: { spots: catalogue.slice(start, start + 24), total: catalogue.length, page_size: 24, version: "t-1" } });
    }
    const one = url.pathname.match(/^\/spots\/(spot-\d+)$/);
    if (one) {
      const found = catalogue.find((entry) => entry.slug === one[1]);
      return route.fulfill({ json: { ...found, status: "published", origin: "official", editorial: { description: "Testspot." } } });
    }
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    if (/^\/spots\/[^/]+\/(forecast|live|wind-climatology)/.test(url.pathname)) {
      return route.fulfill({ status: 404, json: { detail: "none" } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Seite 2", exact: true }).click();
  const card = page.locator("p", { hasText: /^Spot 40$/ });
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await page.mouse.move(200, 300);
  await page.mouse.wheel(0, 150);
  await page.waitForTimeout(600);
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(300);

  await card.click();
  await expect(page).toHaveURL(/\/spot\/spot-40/);
  // A tab switch on the spot page is not a step of its own for the arrow.
  await page.getByRole("tab", { name: "Daten" }).click();
  await expect(page).toHaveURL(/\/daten/);
  await page.locator("[data-page-back]").click();

  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
  await expect(page.getByRole("button", { name: "Seite 2", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(card).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 40);
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(before + 40);
});

test("direct spot link shows its static preview while the record is pending", async ({ page }) => {
  await page.route("**/spot-preview/spot-12.json", route => route.fulfill({ json: spots[12] }));
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/spots/spot-12", async route => {
    await pending;
    await route.fulfill({ status: 404, json: { detail: "Spot not found" } });
  });
  try {
    await page.goto("/spot/spot-12/info", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Spot 12", exact: true })).toBeVisible();
  } finally {
    release();
  }
});
