// The landing catalogue baked into the build as a static file.
//
// On a cold start `/spots/landing` waits for the Python function (~3 s import
// plus DB connect, ~5-6 s in all, measured 2026-12-18), and the edge copy is
// empty after every deploy. The build already fetches that catalogue for the
// hero seed; it now also writes it to `/landing-catalog/<hash>.json` (cached
// immutably) and names the file in a <meta>. The landing bootstrap fetches it
// at once, so the spot tiles render and are clickable before the API answers.
// The live catalogue replaces it as soon as it arrives.
//
// The file holds catalogue data only (name, photo, region, sports), no live
// conditions, so a copy from deploy time is safe to show for a few seconds.
//
// Deliberately free of React, i18n and the API client: the landing bootstrap
// imports this module before the app bundle, so it must stay tiny.

/** `<meta name>` whose `content` is the catalogue file's path. */
export const LANDING_CATALOG_META = "swd-landing-catalog";

/** Folder under the site root that holds the build's catalogue file. */
export const LANDING_CATALOG_DIR = "landing-catalog";

const CATALOG_PATH = /^\/landing-catalog\/[A-Za-z0-9_-]+\.json$/;

/** The shape the landing reads; checked loosely so a bad file is ignored. */
export interface LandingCatalogSeed {
  spots: unknown[];
  total: number;
  version: string;
  page_size: number;
  origins_mixed: boolean;
}

declare global {
  interface Window {
    __SWD_LANDING_CATALOG__?: Promise<LandingCatalogSeed | undefined>;
  }
}

/** Path of the catalogue file the build named, or null. */
export function landingCatalogHref(doc: Pick<Document, "querySelector"> = document): string | null {
  const content = doc
    .querySelector<HTMLMetaElement>(`meta[name="${LANDING_CATALOG_META}"]`)
    ?.getAttribute("content");
  return content && CATALOG_PATH.test(content) ? content : null;
}

export function isLandingCatalogSeed(value: unknown): value is LandingCatalogSeed {
  if (!value || typeof value !== "object") return false;
  const body = value as Partial<LandingCatalogSeed>;
  return (
    Array.isArray(body.spots) &&
    body.spots.length > 0 &&
    typeof body.total === "number" &&
    typeof body.version === "string" &&
    typeof body.page_size === "number"
  );
}

/** Start downloading the catalogue file once; failures resolve to undefined. */
export function startLandingCatalogSeed(
  win: Window = window,
  load: typeof fetch = fetch,
): Promise<LandingCatalogSeed | undefined> | undefined {
  if (win.__SWD_LANDING_CATALOG__) return win.__SWD_LANDING_CATALOG__;
  const href = landingCatalogHref(win.document);
  if (!href) return undefined;
  const pending = load(href, { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : undefined))
    .then((body: unknown) => (isLandingCatalogSeed(body) ? body : undefined))
    .catch(() => undefined);
  win.__SWD_LANDING_CATALOG__ = pending;
  return pending;
}

/** The download started by the bootstrap, if this page load has one. */
export function landingCatalogSeed(): Promise<LandingCatalogSeed | undefined> | undefined {
  return typeof window === "undefined" ? undefined : window.__SWD_LANDING_CATALOG__;
}

/** The resolved seed, kept for synchronous readers (spot page preview). */
let resolved: LandingCatalogSeed | undefined;
export function resolvedLandingCatalogSeed(): LandingCatalogSeed | undefined {
  return resolved;
}
export function rememberLandingCatalogSeed(seed: LandingCatalogSeed | undefined): void {
  if (seed) resolved = seed;
}
