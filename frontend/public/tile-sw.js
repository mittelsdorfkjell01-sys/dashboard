/*
 * Tile cache for the public maps (2026-12-03, "die Karte soll nicht jedes Mal
 * neu laden"). Handles ONLY map tiles; every other request passes through
 * untouched (no respondWith).
 *
 * - OpenFreeMap vector tiles and fonts, and the terrarium height tiles
 *   (Mapterhorn relief, Mapzen depths), are immutable per address — or
 *   change so rarely that an old copy is fine: cache first, so a view seen
 *   once opens at once, also after a restart.
 * - The OpenFreeMap TileJSON (/planet) names the current dated build: network
 *   first, the cached copy only offline — new builds arrive on their own.
 * - The maps' floor (/map-floor/vN/, 2026-12-21) is versioned by its folder:
 *   cache first.
 * - Esri imagery is NOT stored: its terms restrict keeping tiles. It stays in
 *   the ordinary browser cache.
 * - At most MAX_ENTRIES tiles (~150–250 MB); the oldest go first.
 *
 * Kill switch: replace this file with one that calls
 * `self.registration.unregister()` and deletes the caches.
 * The URLs match lib/mapTileSources.ts.
 */
const CACHE = "swd-tiles-v1";
const MAX_ENTRIES = 3000;
const TRIM_EVERY = 100;
const pendingTiles = new Map();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith("swd-tiles-") && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

/** "index" (network first), "tile" (cache first) or null (not ours). */
function kindOf(url) {
  if (url.hostname === "tiles.openfreemap.org") return /^\/planet\/?$/.test(url.pathname) ? "index" : "tile";
  if (url.hostname === "s3.amazonaws.com" && url.pathname.startsWith("/elevation-tiles-prod/terrarium/")) return "tile";
  if (url.hostname === "tiles.mapterhorn.com" && !url.pathname.startsWith("/imagery/") && url.pathname.endsWith(".webp")) return "tile";
  if (url.origin === self.location.origin && url.pathname.startsWith("/map-floor/")) return "tile";
  return null;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const kind = kindOf(new URL(request.url));
  if (!kind) return;
  event.respondWith(kind === "index" ? networkFirst(request, event) : cacheFirst(request, event));
});

/** Only complete, readable answers are kept (never opaque or partial ones). */
const storable = (response) => response.ok && response.status === 200 && response.type !== "opaque";

async function cacheFirst(request, event) {
  if (request.headers.has("Range")) return fetch(request);
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const key = JSON.stringify([request.url, request.mode, request.credentials, request.cache, [...request.headers]]);
  let pending = pendingTiles.get(key);
  if (!pending) {
    pending = fetch(request).then((response) => {
      if (!storable(response)) return { response, saved: Promise.resolve() };
      return { response, saved: keep(cache, request, response.clone()).catch(() => undefined) };
    });
    pendingTiles.set(key, pending);
    const cleanup = () => pendingTiles.delete(key);
    const settled = pending.then(({ saved }) => saved).then(cleanup, cleanup);
    event.waitUntil(settled);
  }
  const { response } = await pending;
  return response.clone();
}

async function networkFirst(request, event) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (storable(response)) event.waitUntil(cache.put(request, response.clone()));
    return response;
  } catch (error) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw error;
  }
}

let putsSinceTrim = 0;
async function keep(cache, request, response) {
  await cache.put(request, response);
  putsSinceTrim += 1;
  if (putsSinceTrim < TRIM_EVERY) return;
  putsSinceTrim = 0;
  // keys() lists in insertion order: the oldest tiles go first.
  const keys = await cache.keys();
  const excess = keys.length - MAX_ENTRIES;
  for (let index = 0; index < excess; index += 1) await cache.delete(keys[index]);
}
