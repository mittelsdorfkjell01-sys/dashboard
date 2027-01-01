// Landing hero photos baked into the landing HTML at build time.
//
// A first visit has no cached reel, so the hero used to wait for
// `/spots/landing`. When the edge copy had lapsed, that meant waiting for a
// cold Python start (~3-4 s, measured 2026-12-11). The build now embeds a few
// curated reel spots as inert JSON; the bootstrap picks one at random and starts
// its download before React has loaded. The live reel takes over once it
// arrives and keeps this photo first while it is still curated.
//
// Deliberately free of React, i18n and the API client: the landing bootstrap
// imports this module before the app bundle, so it must stay tiny.

import { hostedSrcSet, hotlinkSrcSet } from "./heroSource.ts";

/** Element id of the `<script type="application/json">` the build injects. */
export const HERO_SEED_ELEMENT_ID = "swd-hero-seed";

/** localStorage key of the reel LandingHero persists for returning visitors. */
export const REEL_CACHE_KEY = "swd.hero-reel.v1";

/** Whether a returning visitor has a non-empty persisted reel. */
export function hasCachedHeroReel(): boolean {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(REEL_CACHE_KEY) ?? "[]");
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

/** How many reel spots the build embeds; one is chosen per visit. */
export const HERO_SEED_COUNT = 3;

/** The start photos (product decision 2027-01-01): the first hero of every
 * visit is one of these, first-time and returning visitors alike, while the
 * spot is still curated for the reel. The rest of the reel rotates after it.
 * A spot missing from the reel is skipped; with none left, any reel photo
 * leads, as before. */
export const HERO_START_SLUGS: readonly string[] = [
  "cantabria-somo",
  "fuerteventura-majanicho",
  "gran-canaria-las-palmas-la-barra",
];

/** Whether a spot is one of the fixed start photos. */
export function isHeroStartSpot(slug?: string | null): boolean {
  return Boolean(slug && HERO_START_SLUGS.includes(slug));
}

/** `sizes` of the full-bleed hero. Shared with HeroImage so the preload and
 * the rendered <img> select the same candidate (otherwise it loads twice). */
export const HERO_SIZES = "(max-width: 639px) 98vw, 100vw";

/** `sizes` of the landing reel. On phones it asks for at most a 768 px file
 * even on 3x displays (256 css px x 3): the landing photo sits under the
 * header wash and the bottom tint, and the next step up is 2-3x the bytes
 * (351 kB vs 150 kB measured 2026-12-13), the largest cost of a cold first
 * photo. Spot pages keep HERO_SIZES. Boot layer and LandingHero share it so the
 * same file is chosen and downloaded once. */
export const LANDING_HERO_SIZES = "(max-width: 639px) 256px, 100vw";

/** The parts of a `/spots/landing` record this module reads. */
export interface HeroSeedSpot {
  id: string;
  slug?: string | null;
  image?: {
    url?: string | null;
    width?: number | null;
    delivery?: string | null;
    provider?: string | null;
    hero_reel?: boolean | null;
    focal?: { x: number; y: number } | null;
    focal_mobile?: { x: number; y: number } | null;
    rotation?: number | null;
    /** Same-origin copy written by the build (`/hero-seed/<file>`), so the
     * first photo arrives over the page's own connection. */
    seed_path?: string | null;
  } | null;
}

/** Folder under the site root that holds the build's copies of the seed
 * photos (content-hashed file names, cached immutably; see vercel.json). */
export const HERO_SEED_DIR = "hero-seed";

const SEED_PATH = /^\/hero-seed\/[A-Za-z0-9._-]+$/;

/** URL the hero shows for a seed spot: the same-origin copy when the build
 * made one, else the stored photo URL. Boot layer and React both use it, so the
 * browser downloads the photo once. */
export function heroSeedUrl(spot: HeroSeedSpot, origin?: string): string | undefined {
  const path = spot.image?.seed_path;
  const base = origin ?? (typeof location === "undefined" ? undefined : location.origin);
  if (path && SEED_PATH.test(path) && base) return new URL(path, base).href;
  const url = spot.image?.url;
  return url && /^https:\/\//i.test(url) ? url : undefined;
}

/** Id of the pre-React hero layer; LandingHero removes it once its own
 * (identical) photo is decoded. */
export const BOOT_HERO_ID = "swd-boot-hero";

/** srcset of the hero, exactly as HeroImage builds it, or undefined when the
 * photo has no width-aware delivery (those never lead the reel). */
export function heroSeedSrcSet(spot: HeroSeedSpot, origin?: string): string | undefined {
  const url = heroSeedUrl(spot, origin);
  if (!url) return undefined;
  if (spot.image?.delivery === "hotlinked") {
    return hotlinkSrcSet(url, spot.image.provider);
  }
  return hostedSrcSet(url, spot.image?.width);
}

/** Build-time choice. The fixed start photos (HERO_START_SLUGS) that are
 * curated and responsive, in their listed order; a hotlinked one is embedded
 * with its provider URL (the build never copies it, see copySeedPhotos).
 * Without any of them: curated reel spots with a responsive photo of our own
 * (hosted: the build copies it to the site's origin; hotlinked Unsplash photos
 * must stay on Unsplash's CDN under its API terms), shuffled, at most
 * HERO_SEED_COUNT. `random` is injectable for tests. */
export function selectHeroSeedSpots<T extends HeroSeedSpot>(
  spots: readonly T[],
  random: () => number = Math.random,
): T[] {
  const start = HERO_START_SLUGS.flatMap((slug) =>
    spots.filter(
      (spot) =>
        spot.slug === slug &&
        Boolean(spot.image?.hero_reel) &&
        Boolean(heroSeedSrcSet(spot)),
    ),
  );
  if (start.length > 0) return start.slice(0, HERO_SEED_COUNT);
  const eligible = spots.filter(
    (spot) =>
      Boolean(spot.image?.hero_reel) &&
      spot.image?.delivery !== "hotlinked" &&
      Boolean(heroSeedSrcSet(spot)),
  );
  for (let i = eligible.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
  }
  return eligible.slice(0, HERO_SEED_COUNT);
}

/** Serialise for an inline `<script type="application/json">`: `<` is escaped
 * so no value can close the element. */
export function serializeHeroSeed(spots: readonly HeroSeedSpot[]): string {
  return JSON.stringify(spots).replace(/</g, "\\u003c");
}

declare global {
  interface Window {
    __SWD_HERO_SEED__?: HeroSeedSpot | null;
  }
}

/** Read the embedded spots. Anything malformed counts as "no seed". */
export function readHeroSeed(doc: Document = document): HeroSeedSpot[] {
  const raw = doc.getElementById(HERO_SEED_ELEMENT_ID)?.textContent;
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as HeroSeedSpot[]).filter((spot) => Boolean(heroSeedSrcSet(spot)))
      : [];
  } catch {
    return [];
  }
}

function focalPosition(focal?: { x: number; y: number } | null): string {
  return focal && Number.isFinite(focal.x) && Number.isFinite(focal.y)
    ? `${focal.x}% ${focal.y}%`
    : "50% 50%";
}

/** The phone (<640px) hero height: the first row of tiles stays in view
 *  under the photo. `.landing-hero` in index.css carries the same expression
 *  (a test keeps the two identical). */
export const LANDING_HERO_MOBILE_HEIGHT =
  "max(360px,calc(100svh - 60px - (100vw - 48px) / 2 * 0.5625 - 76px - 4px))";

/** The desktop (≥1024px) hero height; `.landing-hero` in index.css carries
 *  the same expression (a test keeps the two identical). */
export const LANDING_HERO_DESKTOP_HEIGHT =
  "max(360px,calc(100svh - 64px - (min(100vw,1570px) - 192px) / 5 * 0.5625 - 76px - 16px))";

/**
 * Paint the chosen photo before the app bundle has loaded. It mirrors the
 * landing hero (section height, object-cover crop, focal point, rotation, the
 * bottom tint and the white header wash) so React's hero replaces it without a
 * visible change. Styles are inline because the app CSS is not loaded yet.
 */
function paintBootHero(pick: HeroSeedSpot, srcset: string): HTMLImageElement | null {
  const root = document.getElementById("root");
  if (!root) return null;
  const image = pick.image ?? {};
  const rotation = Math.max(-5, Math.min(5, Number(image.rotation) || 0));
  const transform = rotation
    ? `rotate(${rotation}deg) scale(${1 + Math.abs(rotation) * 0.04})`
    : "none";
  const style = document.createElement("style");
  style.textContent = `
#${BOOT_HERO_ID}{position:absolute;inset:0 0 auto 0;height:${LANDING_HERO_MOBILE_HEIGHT};overflow:hidden;background:#161210;pointer-events:none}
#${BOOT_HERO_ID} img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${focalPosition(image.focal_mobile ?? image.focal)};transform:${transform}}
#${BOOT_HERO_ID} .tint{position:absolute;inset:0;background:linear-gradient(to bottom,transparent,transparent,rgba(36,28,23,.35))}
#${BOOT_HERO_ID} .wash{position:absolute;inset:0 0 auto 0;height:9rem;background:linear-gradient(to bottom,rgba(255,255,255,.82) 0%,rgba(255,255,255,.62) 38%,rgba(255,255,255,.28) 70%,rgba(255,255,255,0) 100%)}
@media (min-width:640px){#${BOOT_HERO_ID}{height:100svh}#${BOOT_HERO_ID} img{object-position:${focalPosition(image.focal)}}#${BOOT_HERO_ID} .wash{height:11rem}}
@media (min-width:1024px){#${BOOT_HERO_ID}{height:${LANDING_HERO_DESKTOP_HEIGHT}}}`;
  const layer = document.createElement("div");
  layer.id = BOOT_HERO_ID;
  layer.setAttribute("aria-hidden", "true");
  const img = document.createElement("img");
  img.alt = "";
  img.setAttribute("fetchpriority", "high");
  img.sizes = LANDING_HERO_SIZES;
  // srcset only: it already lists the stored URL as its widest candidate, and
  // no seed text ever lands in `src` (CodeQL js/xss-through-dom).
  img.srcset = srcset;
  const tint = document.createElement("div");
  tint.className = "tint";
  const wash = document.createElement("div");
  wash.className = "wash";
  layer.append(img, tint, wash);
  document.head.appendChild(style);
  root.insertBefore(layer, root.firstChild);
  return img;
}

/** Remove the pre-React hero layer (no-op when none was painted). */
export function removeBootHero(): void {
  document.getElementById(BOOT_HERO_ID)?.remove();
}

/**
 * Called by the landing bootstrap before the app bundle loads: picks this
 * visit's photo from the embedded seed and paints it at once. Returning
 * visitors keep their cached reel (LandingHero reads it), so nothing is chosen
 * for them here.
 */
export function startLandingHeroSeed(): Promise<void> {
  window.__SWD_HERO_SEED__ = null;
  if (hasCachedHeroReel()) return Promise.resolve();
  const seeds = readHeroSeed();
  if (seeds.length === 0) return Promise.resolve();
  const pick = seeds[Math.floor(Math.random() * seeds.length)];
  const srcset = heroSeedSrcSet(pick);
  if (!srcset) return Promise.resolve();
  window.__SWD_HERO_SEED__ = pick;
  const img = paintBootHero(pick, srcset);
  return img ? bootHeroPainted(img) : Promise.resolve();
}

/** Longest the app start waits for the boot photo (a slow or failing photo
 * must never hold the page back for long). */
export const BOOT_HERO_MAX_WAIT_MS = 1200;

/**
 * Resolves once the boot photo is decoded and has been on screen for a frame,
 * or after BOOT_HERO_MAX_WAIT_MS. The bootstrap starts the app only then: on a
 * throttled phone the photo had arrived at ~0.71 s but appeared only at
 * ~1.1 s, because evaluating the app bundle kept the main thread from
 * painting it (measured 2026-12-13).
 */
function bootHeroPainted(img: HTMLImageElement): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    window.setTimeout(finish, BOOT_HERO_MAX_WAIT_MS);
    const afterPaint = () =>
      requestAnimationFrame(() => requestAnimationFrame(finish));
    img.decode().then(afterPaint, finish);
  });
}

/** The photo the bootstrap chose for this visit, if any. */
export function chosenHeroSeed(): HeroSeedSpot | null {
  return typeof window === "undefined" ? null : window.__SWD_HERO_SEED__ ?? null;
}
