import { expect, test } from "@playwright/test";
import { mockBackend } from "./fixtures/publicMapBackend";

// The tile cache (public/tile-sw.js): map tiles stay in the browser after the
// first view, nothing else is stored. Real OpenFreeMap tiles (a service
// worker's requests bypass `page.route`).
test.use({ serviceWorkers: "allow" });

test("map tiles are kept between visits, other requests are not", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "one engine is enough for the cache contract");
  test.setTimeout(90_000);
  await mockBackend(page, undefined, false, {});
  await page.goto("/map?mode=spots&lat=54&lon=10&z=9");
  // Installed and in control (it claims open pages on activation).
  await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, undefined, { timeout: 30_000 });
  // A view after control: its tiles go through the cache.
  await page.goto("/map?mode=spots&lat=54.3&lon=10.4&z=10");
  await expect.poll(async () => page.evaluate(async () => {
    const cache = await caches.open("swd-tiles-v1");
    return (await cache.keys()).map((request) => request.url);
  }), { timeout: 30_000 }).toEqual(expect.arrayContaining([expect.stringMatching(/^https:\/\/tiles\.openfreemap\.org\/.+\.pbf$/)]));
  const urls = await page.evaluate(async () => (await (await caches.open("swd-tiles-v1")).keys()).map((request) => request.url));
  // Tiles, and the maps' own floor (/map-floor/, versioned by folder).
  expect(urls.every((url) => /^https:\/\/(tiles\.openfreemap\.org|tiles\.mapterhorn\.com|s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium)\//.test(url) || new URL(url).pathname.startsWith("/map-floor/"))).toBe(true);
});
