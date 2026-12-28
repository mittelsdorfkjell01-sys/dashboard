import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const region = {
  id: "r1",
  slug: "kieler-bucht",
  name: "Kieler Bucht",
  country: "DE",
  center: { lat: 54.4, lon: 10.2 },
  description: "Surfregion an der Ostsee.",
  image: null,
  season: null,
  defaults: null,
  status: "published",
  updated_at: "2026-11-18T00:00:00Z",
};

async function mockPublicApi(page: Page) {
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots" || url.pathname === "/spots/top") {
      return route.fulfill({ json: [] });
    }
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: [], total: 0, version: "test" } });
    }
    if (url.pathname === "/spots/version") {
      return route.fulfill({ json: { version: "test", origins_mixed: false } });
    }
    if (url.pathname === "/regions") return route.fulfill({ json: [region] });
    if (url.pathname === "/regions/by-slug/kieler-bucht") {
      return route.fulfill({ json: region });
    }
    if (url.pathname === "/regions/r1/season") {
      return route.fulfill({ json: { weeks: [], months: [] } });
    }
    if (url.pathname === "/areas/best-weeks") {
      return route.fulfill({ json: { weeks: [] } });
    }
    return route.fulfill({ status: 404, json: { detail: "mock missing" } });
  });
}

async function expectAccessibleWithoutOverflow(page: Page) {
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(
    accessibility.violations.filter((item) => ["serious", "critical"].includes(item.impact ?? "")),
  ).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test("landing remains usable with an empty catalogue", async ({ page }) => {
  await mockPublicApi(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /surfwind data/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Alle Spots entdecken" })).toBeVisible();
  await expectAccessibleWithoutOverflow(page);
});

test("region detail renders its empty state", async ({ page }) => {
  // The section bands fade in on scroll. Without reduced motion axe measured
  // their colours mid-fade (opacity 0, blended text) and flagged contrast in
  // Firefox — the finished page was never the problem.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockPublicApi(page);
  await page.goto("/region/kieler-bucht");
  await expect(page.getByRole("heading", { name: "Kieler Bucht", exact: true })).toBeVisible();
  await expect(page.getByText(/Keine Spots/)).toBeVisible();
  const descriptionSection = page
    .getByText("Surfregion an der Ostsee.")
    .locator("xpath=ancestor::section[1]");
  await descriptionSection.scrollIntoViewIfNeeded();
  await expect(descriptionSection).toHaveCSS("opacity", "1");
  const seasonSection = page.locator("#season");
  await seasonSection.scrollIntoViewIfNeeded();
  await expect(seasonSection).toHaveCSS("opacity", "1");
  await expectAccessibleWithoutOverflow(page);
});

test("region page: country beside the name, back arrow stays where it stood", async ({ page }) => {
  await mockPublicApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/region/kieler-bucht");
  const heading = page.getByRole("heading", { name: "Kieler Bucht", exact: true });
  await expect(heading).toBeVisible();
  // The country sits on the name's line, the spot count underneath (2026-12-06).
  const country = heading.locator("xpath=following-sibling::p[1]");
  await expect(country).toHaveText("Deutschland");
  const back = page.locator("[data-page-back]");
  await expect(back).toHaveCount(1);
  await expect(back).toHaveClass(/back-glyph-on-photo/);
  const top = (await back.boundingBox())!;
  await page.mouse.move(200, 500);
  await page.mouse.wheel(0, 900);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
  await expect(back).not.toHaveClass(/back-glyph-on-photo/);
  const scrolled = (await back.boundingBox())!;
  expect(Math.round(scrolled.x)).toBe(Math.round(top.x));
  expect(Math.round(scrolled.y)).toBe(Math.round(top.y));
});

// 2026-12-28 ("Hohe Kapsel"): with a mouse the back control is the bare
// arrow; its upright capsule grows in as the pointer comes near and is whole
// on hover. On touch it always stands.
test("back capsule: hidden at rest, grows in on approach, whole on hover", async ({ page }) => {
  await mockPublicApi(page);
  await page.goto("/kontakt");
  const back = page.locator("[data-page-back]");
  await expect(back).toBeVisible();
  const capsule = () => back.evaluate((element) => {
    const style = getComputedStyle(element, "::before");
    return { opacity: Number(style.opacity), width: style.width, height: style.height };
  });
  const fine = await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches);
  const box = (await back.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  expect((await capsule()).height).toBe("52px");
  expect((await capsule()).width).toBe("34px");
  if (!fine) {
    expect((await capsule()).opacity).toBe(1);
    return;
  }
  await page.mouse.move(cx + 300, cy + 300);
  await expect.poll(async () => (await capsule()).opacity).toBe(0);
  await page.mouse.move(cx + 47, cy);
  await expect.poll(async () => (await capsule()).opacity).toBeGreaterThan(0.3);
  expect((await capsule()).opacity).toBeLessThan(0.7);
  await page.mouse.move(cx, cy);
  await expect.poll(async () => (await capsule()).opacity).toBe(1);
  await page.mouse.move(cx + 300, cy + 300);
  await expect.poll(async () => (await capsule()).opacity).toBe(0);
});
