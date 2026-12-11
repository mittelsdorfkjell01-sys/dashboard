import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const directory = fileURLToPath(new URL("../dist/assets/", import.meta.url));
const files = (await readdir(directory)).filter((name) => name.endsWith(".js"));
const sizes = await Promise.all(
  files.map(async (name) => {
    const path = join(directory, name);
    return {
      name,
      bytes: (await stat(path)).size,
      gzipBytes: gzipSync(await readFile(path)).byteLength,
    };
  })
);
// MapLibre is one vendor chunk, loaded only on map pages; 6.19 grew it to
// ~1.07 MB raw / ~293 KB gzip (2026-11-28), so it gets 1.2 MB / 300 KB.
// Every other chunk keeps 1 MB / 250 KB.
const isMapLibre = (name) => /^maplibre-(?!gl-worker)/.test(name);
// The HEIC decoder (libheif as asm.js, lib/imageNormalize) is ~3.2 MB raw /
// ~800 KB gzip. It is only fetched when someone picks a HEIC photo in a browser
// that can't decode it natively, so it never touches a normal page load.
const isHeicDecoder = (name) => /^heic-to-/.test(name);
const rawBudget = (name) => (isHeicDecoder(name) ? 3_600_000 : isMapLibre(name) ? 1_200_000 : 1_000_000);
const gzipBudget = (name) => (isHeicDecoder(name) ? 900_000 : isMapLibre(name) ? 300_000 : 250_000);
const tooLarge = sizes.filter(({ name, bytes }) => bytes > rawBudget(name));
const tooLargeCompressed = sizes.filter(({ name, gzipBytes }) => gzipBytes > gzipBudget(name));
const tooLargeSpotDetail = sizes.filter(
  ({ name, gzipBytes }) => /^SpotDetail-/.test(name) && gzipBytes > 100_000
);
const isAdminBuild = process.env.VITE_INCLUDE_ADMIN === "true";
const hasAdminChunk = files.some((name) => /admin/i.test(name));
// dist/index.html is the landing boot document served at "/", dist/app.html
// the SPA shell every other route falls back to (vite.config.ts,
// "landing-at-root"). Both must exist and agree on indexability.
const readDist = (name) => readFile(fileURLToPath(new URL(`../dist/${name}`, import.meta.url)), "utf8");
const [indexHtml, appHtml] = await Promise.all([readDist("index.html"), readDist("app.html")]);
const noIndex = (html) => html.includes('name="robots"') && html.includes("noindex");
const hasNoIndex = noIndex(indexHtml) && noIndex(appHtml);
if (noIndex(indexHtml) !== noIndex(appHtml)) {
  console.error("index.html and app.html disagree on search-engine indexing.");
  process.exit(1);
}
// The landing document is recognised by its own preload of the landing spot
// list; the SPA shell never carries it. (Until 2026-12-08 the marker was the
// static boot hero, removed when the hero became a randomised curated pick.)
if (!isAdminBuild && !indexHtml.includes('href="/api/spots/landing"')) {
  console.error("Public build: dist/index.html must be the landing boot document.");
  process.exit(1);
}
if (!isAdminBuild && hasAdminChunk) {
  console.error("Public build contains an admin chunk.");
  process.exit(1);
}
if (isAdminBuild && !hasAdminChunk) {
  console.error("Admin build is missing its admin chunks.");
  process.exit(1);
}
if (isAdminBuild && !hasNoIndex) {
  console.error("Admin build must prevent search-engine indexing.");
  process.exit(1);
}
if (!isAdminBuild && hasNoIndex) {
  console.error("Public build must remain indexable.");
  process.exit(1);
}
if (tooLarge.length) {
  console.error(`Bundle budget exceeded: ${tooLarge.map(({ name, bytes }) => `${name} (${bytes} B)`).join(", ")}`);
  process.exit(1);
}
if (tooLargeCompressed.length || tooLargeSpotDetail.length) {
  const failures = [...new Map(
    [...tooLargeCompressed, ...tooLargeSpotDetail].map((entry) => [entry.name, entry])
  ).values()];
  console.error(
    `Compressed bundle budget exceeded: ${failures
      .map(({ name, gzipBytes }) => `${name} (${gzipBytes} B gzip)`)
      .join(", ")}`
  );
  process.exit(1);
}
console.log(
  `Bundle budget ok. Largest chunk: ${Math.max(0, ...sizes.map(({ bytes }) => bytes))} B raw / ` +
    `${Math.max(0, ...sizes.map(({ gzipBytes }) => gzipBytes))} B gzip.`
);
