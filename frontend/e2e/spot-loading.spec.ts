import { expect, test, type Page } from "@playwright/test";

// 2026-12-24: opening a spot never shows a bare "Lädt…" line. The Info page's
// code is fetched ahead on idle, and until it is in, the page shows grey
// placeholders where its content will appear.

const spot = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "spot-1",
  name: "Spot 1",
  region_id: null,
  region_name: "Testregion",
  region_country: "DE",
  location: { lat: 54, lon: 10 },
  sports: ["kitesurf"],
  image: null,
};

function mockBackend(page: Page) {
  return page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/spots/landing") {
      return route.fulfill({ json: { spots: [spot], total: 1, page_size: 24, version: "t-1" } });
    }
    if (url.pathname === "/auth/me" || url.pathname === "/account/me") {
      return route.fulfill({ status: 401, json: { detail: "not authenticated" } });
    }
    if (/^\/spots\/[^/]+\/(forecast|live|wind-climatology)/.test(url.pathname)) {
      return route.fulfill({ status: 404, json: { detail: "none" } });
    }
    return route.fulfill({ json: [] });
  });
}

const spotChunk = /\/assets\/SpotDetail-[^/]*\.js$/;

test("the start page fetches the Info page's code once it is idle", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => { if (spotChunk.test(new URL(request.url()).pathname)) requested.push(request.url()); });
  await mockBackend(page);
  await page.goto("/");
  await expect.poll(() => requested.length, { timeout: 8000 }).toBeGreaterThan(0);
});

test("with Save-Data the Info page's code is not fetched ahead", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => { if (spotChunk.test(new URL(request.url()).pathname)) requested.push(request.url()); });
  await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
  await mockBackend(page);
  await page.goto("/");
  await page.waitForTimeout(5000);
  expect(requested).toEqual([]);
});

test("while the Info page's code loads, the page shows placeholders, not a loading line", async ({ page }) => {
  let releaseChunk: () => void = () => undefined;
  const chunkHeld = new Promise<void>((resolve) => { releaseChunk = resolve; });
  await page.route(spotChunk, async (route) => {
    await chunkHeld;
    await route.continue();
  });
  await mockBackend(page);
  await page.goto("/spot/spot-1/info");
  await expect(page.locator("[aria-busy='true'] .animate-pulse").first()).toBeVisible();
  // The loading word is there for screen readers only, never on screen.
  const loadingWords = page.getByText("Lädt", { exact: false });
  await expect(loadingWords).toHaveCount(1);
  await expect(loadingWords).toHaveClass(/\bsr-only\b/);
  releaseChunk();
});
