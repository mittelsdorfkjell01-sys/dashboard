import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { APIResponse, Page, Route } from "@playwright/test";

/**
 * Third-party map tiles for the screenshot specs (option 47, 2026-12-28):
 * Esri imagery, OpenFreeMap vector tiles, TileJSON, glyphs and the sea depths. Live tiles
 * change (new imagery, a new OpenFreeMap build) and the network wobbles, so
 * the specs replay recorded copies from e2e/fixtures/tiles.
 *
 *   E2E_RECORD_TILES=1 npx playwright test e2e/map-visual.spec.ts   # record
 *
 * Without the variable a missing copy answers 404, the same every run.
 */
const DIR = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "tiles");
const LIVE = "https://surfwinddata.com";
const THIRD_PARTY = /^https:\/\/(server\.arcgisonline\.com|tiles\.openfreemap\.org)\//;

const fileFor = (key: string) => path.join(DIR, `${createHash("sha1").update(key).digest("hex").slice(0, 20)}.gz`);
/** Headers worth keeping: the body's type and, for range answers, its range. */
const KEEP = ["content-type", "content-range", "accept-ranges"];

type Saved = { status: number; headers: Record<string, string> };

/** One gzipped copy per URL and byte range: the first line is the status and headers as JSON. */
async function replay(route: Route, key: string, live: () => Promise<APIResponse>, record: boolean) {
  const file = fileFor(key);
  if (existsSync(file)) {
    const saved = gunzipSync(readFileSync(file));
    const split = saved.indexOf(0x0a);
    const head = JSON.parse(saved.subarray(0, split).toString("utf8")) as Saved;
    return route.fulfill({ status: head.status, headers: { ...head.headers, "access-control-allow-origin": "*" }, body: saved.subarray(split + 1) });
  }
  if (!record) return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
  const response = await live();
  const body = await response.body();
  const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => KEEP.includes(name)));
  if (response.ok()) writeFileSync(file, gzipSync(Buffer.concat([Buffer.from(`${JSON.stringify({ status: response.status(), headers } satisfies Saved)}\n`), body]), { level: 9 }));
  return route.fulfill({ status: response.status(), headers: { ...headers, "access-control-allow-origin": "*" }, body });
}

export async function replayTiles(page: Page) {
  const record = process.env.E2E_RECORD_TILES === "1";
  if (record) mkdirSync(DIR, { recursive: true });
  await page.route(THIRD_PARTY, (route) => replay(route, route.request().url(), () => route.fetch(), record));
  // The sea depths (PMTiles, read in byte ranges) come from the live site's
  // /map-depth rewrite; vite preview has no such rewrite.
  await page.route(/^http:\/\/127\.0\.0\.1:\d+\/map-depth\//, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const range = (await request.allHeaders()).range ?? "";
    return replay(route, `${pathname} ${range}`, () => page.request.get(`${LIVE}${pathname}`, { headers: range ? { range } : {} }), record);
  });
}

/** Same random numbers every run (particles seed from Math.random). */
export async function seedRandom(page: Page, seed = 1) {
  await page.addInitScript((start) => {
    let state = start >>> 0;
    Math.random = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }, seed);
}
