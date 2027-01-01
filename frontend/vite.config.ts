import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import {
  HERO_SEED_DIR,
  HERO_SEED_ELEMENT_ID,
  heroSeedSrcSet,
  selectHeroSeedSpots,
  serializeHeroSeed,
  type HeroSeedSpot,
} from "./src/lib/landingHeroSeed.ts";
import {
  LANDING_CATALOG_DIR,
  LANDING_CATALOG_META,
  isLandingCatalogSeed,
} from "./src/lib/landingCatalogSeed.ts";

/** Fetch the live landing catalogue and keep a few curated reel spots for the
 * landing HTML. Any failure only logs: the page then behaves as before (hero
 * waits for `/spots/landing`), so a build never breaks on the network. */
async function fetchHeroSeed(url: string): Promise<{ seed: HeroSeedSpot[]; catalogue: string | null }> {
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as { spots?: HeroSeedSpot[] };
    // Serialised before the photo copies add `seed_path` to the hero spots.
    const catalogue = isLandingCatalogSeed(body) ? JSON.stringify(body) : null;
    const seed = selectHeroSeedSpots(body.spots ?? []);
    console.log(`[landing-hero-seed] embedded ${seed.length} hero photo(s) from ${url}`);
    return { seed, catalogue };
  } catch (error) {
    console.warn(`[landing-hero-seed] no hero seed (${String(error)}); hero waits for the API`);
    return { seed: [], catalogue: null };
  }
}

/** Content-addressed name, so the file can be cached immutably. */
async function catalogueFileName(json: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${LANDING_CATALOG_DIR}/${hex.slice(0, 16)}.json`;
}

const SEED_FILE_NAME = /^[A-Za-z0-9._-]+$/;

/** Copy every srcset candidate of each seed photo into the build, so the first
 * photo comes over the page's own connection instead of a second TLS handshake
 * to the photo host (~0.3-0.5 s on a mobile connection). A spot whose files do
 * not all download keeps its remote URL. Returns the files to emit. */
async function copySeedPhotos(seed: HeroSeedSpot[]): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const spot of seed) {
    const srcset = heroSeedSrcSet(spot);
    // A hotlinked (Unsplash) photo must stay on the provider's CDN.
    if (!srcset || !spot.image || spot.image.delivery === "hotlinked") continue;
    const urls = srcset.split(", ").map((candidate) => candidate.split(" ")[0]);
    try {
      const copies = await Promise.all(
        urls.map(async (url) => {
          const name = new URL(url).pathname.split("/").pop() ?? "";
          if (!SEED_FILE_NAME.test(name)) throw new Error(`unexpected file name in ${url}`);
          const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
          if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
          return [name, new Uint8Array(await response.arrayBuffer())] as const;
        }),
      );
      copies.forEach(([name, bytes]) => files.set(`${HERO_SEED_DIR}/${name}`, bytes));
      // The stored URL is the widest candidate and the last one in the srcset.
      spot.image.seed_path = `/${HERO_SEED_DIR}/${copies[copies.length - 1][0]}`;
    } catch (error) {
      console.warn(`[landing-hero-seed] keeping the remote photo for ${spot.id} (${String(error)})`);
    }
  }
  return files;
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, ".", "");
  // The CARTO basemap key lives in the shared root .env as CARTO_API_KEY (a
  // backend var without the VITE_ prefix, so Vite wouldn't otherwise expose it).
  // `..` resolves to the repo root relative to the frontend cwd the build runs in.
  const rootEnv = loadEnv(mode, "..", "");
  const adminBuild = env.VITE_INCLUDE_ADMIN === "true";
  const e2eBuild = mode === "e2e";
  // CARTO basemap key: whatever the deploy sets in the environment (e.g. Vercel)
  // wins, then the frontend's own VITE_CARTO_KEY, then the shared root .env
  // CARTO_API_KEY. Empty = keyless tiles. `process` is read via globalThis so
  // this stays typecheckable without @types/node.
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  // Filled in buildStart: the landing seed and the photo copies it points at.
  let heroSeed: HeroSeedSpot[] = [];
  const spotPreviewFiles = new Map<string, string>();
  let heroSeedFiles = new Map<string, Uint8Array>();
  // The whole landing catalogue as a static file (see landingCatalogSeed.ts).
  let catalogue: { fileName: string; json: string } | null = null;
  const cartoKey =
    proc.VITE_CARTO_KEY ||
    proc.CARTO_API_KEY ||
    env.VITE_CARTO_KEY ||
    rootEnv.CARTO_API_KEY ||
    rootEnv.VITE_CARTO_KEY ||
    "";
  return {
    plugins: [
      react(),
      {
        name: "admin-deployment-noindex",
        transformIndexHtml() {
          if (command !== "build" || !adminBuild) return [];
          return [
            {
              tag: "meta",
              attrs: {
                name: "robots",
                content: "noindex, nofollow, noarchive, nosnippet",
              },
              injectTo: "head",
            },
          ];
        },
      },
      {
        name: "admin-landing-app-bootstrap",
        transformIndexHtml(html, context) {
          if (!adminBuild || !context.filename.endsWith("landing.html")) return html;
          return html.replace("/src/landingBootstrap.ts", "/src/main.tsx");
        },
      },
      {
        // A first visit has no cached hero reel. Embedding a few curated reel
        // spots lets the bootstrap preload a photo at once instead of waiting
        // for `/spots/landing` (a cold Python start when the edge copy lapsed).
        // Opt-in via SWD_HERO_SEED_URL (set in vercel.json), so local, CI and
        // e2e builds stay offline and deterministic.
        name: "landing-hero-seed",
        apply: "build",
        async buildStart() {
          const seedUrl = proc.SWD_HERO_SEED_URL;
          if (!seedUrl || adminBuild || e2eBuild) return;
          const fetched = await fetchHeroSeed(seedUrl);
          heroSeed = fetched.seed;
          catalogue = fetched.catalogue
            ? { fileName: await catalogueFileName(fetched.catalogue), json: fetched.catalogue }
            : null;
          if (catalogue) console.log(`[landing-catalog] /${catalogue.fileName} (${catalogue.json.length} bytes)`);
          if (catalogue) {
            let page = JSON.parse(catalogue.json);
            let loaded = 0;
            for (let number = 1; ; number++) {
              for (const spot of page.spots) {
                for (const ref of [spot.slug, spot.id]) {
                  if (typeof ref === "string" && /^[a-z0-9_-]+$/i.test(ref)) {
                    spotPreviewFiles.set(ref, JSON.stringify(spot));
                  }
                }
              }
              loaded += page.spots.length;
              if (!page.spots.length || loaded >= page.total) break;
              const url = new URL(seedUrl);
              url.searchParams.set("page", String(number + 1));
              const next = await fetchHeroSeed(url.href);
              if (!next.catalogue) break;
              page = JSON.parse(next.catalogue);
            }
          }
          heroSeedFiles = await copySeedPhotos(heroSeed);
          const local = heroSeed.filter((spot) => spot.image?.seed_path).length;
          console.log(`[landing-hero-seed] ${local} of ${heroSeed.length} photo(s) served from /${HERO_SEED_DIR}`);
        },
        generateBundle() {
          spotPreviewFiles.forEach((source, ref) => this.emitFile({
            type: "asset", fileName: `spot-preview/${ref}.json`, source,
          }));
          heroSeedFiles.forEach((source, fileName) => this.emitFile({ type: "asset", fileName, source }));
          if (catalogue) this.emitFile({ type: "asset", fileName: catalogue.fileName, source: catalogue.json });
        },
        transformIndexHtml(html, context) {
          const seed = heroSeed;
          if (!context.filename.endsWith("landing.html")) return html;
          if (catalogue) {
            html = html.replace(
              "</head>",
              `  <meta name="${LANDING_CATALOG_META}" content="/${catalogue.fileName}">\n  </head>`,
            );
          }
          if (seed.length === 0) return html;
          // Open the hosts of photos that could not be copied while the
          // bootstrap downloads (none when every copy succeeded).
          const origins = [
            ...new Set(seed.filter((spot) => !spot.image?.seed_path).map((spot) => new URL(spot.image!.url!).origin)),
          ];
          return {
            html: html.replace(
              "</head>",
              `  <script type="application/json" id="${HERO_SEED_ELEMENT_ID}">${serializeHeroSeed(seed)}</script>\n  </head>`,
            ),
            tags: origins.map((href) => ({
              tag: "link",
              attrs: { rel: "preconnect", href },
              injectTo: "head" as const,
            })),
          };
        },
      },
      {
        // The bootstrap loads the app with a dynamic import, so the browser
        // only discovered the app chunk, its dependencies and its CSS after
        // the bootstrap had run: one extra round trip (~0.4 s on a mobile
        // connection, measured 2026-12-11). Announce them in the landing HTML;
        // `modulepreload` downloads without executing, so the bootstrap still
        // paints the hero first. They are `fetchpriority="low"`: on a phone
        // the ~30 app files otherwise shared the bandwidth with the bootstrap,
        // which only asked for the first photo after ~0.47 s (measured
        // 2026-12-13); the photo is what a visitor sees first.
        name: "landing-preload-app",
        apply: "build",
        enforce: "post",
        transformIndexHtml(_html, context) {
          const { bundle, chunk } = context;
          if (adminBuild || !bundle || !chunk || !context.filename.endsWith("landing.html")) return [];
          const scripts = new Set<string>();
          const styles = new Set<string>();
          const visit = (fileName: string) => {
            const item = bundle[fileName];
            if (!item || item.type !== "chunk" || scripts.has(fileName)) return;
            scripts.add(fileName);
            const css = (item as { viteMetadata?: { importedCss?: Set<string> } }).viteMetadata?.importedCss;
            css?.forEach((file) => styles.add(file));
            item.imports.forEach(visit);
          };
          chunk.dynamicImports.forEach(visit);
          chunk.imports.forEach((file) => scripts.add(file));
          return [
            ...[...styles].map((file) => ({
              tag: "link",
              attrs: { rel: "preload", as: "style", href: `/${file}`, fetchpriority: "low" },
              injectTo: "head" as const,
            })),
            ...[...scripts]
              .filter((file) => !chunk.imports.includes(file))
              .map((file) => ({
                tag: "link",
                attrs: { rel: "modulepreload", crossorigin: true, href: `/${file}`, fetchpriority: "low" },
                injectTo: "head" as const,
              })),
          ];
        },
      },
      {
        // The landing boot page must BE the root document. Vercel serves a
        // static file before any rewrite, so with the SPA shell emitted as
        // dist/index.html the `/ → /landing.html` rewrite never applied and
        // "/" shipped without the boot hero (found 2026-12-05). The build now
        // emits the landing page as index.html and the shell as app.html;
        // every host (vercel.json, Caddyfile, `vite preview` below) falls back
        // to app.html for all other paths. Sources keep their names, so the
        // dev server is unchanged.
        name: "landing-at-root",
        // Not `apply: "build"`: that also kept the preview hook below from
        // running, so `vite preview` (and every e2e run) served /map, /spot/…
        // from the landing document instead of app.html (found 2026-12-31).
        // generateBundle only runs in a build anyway.
        enforce: "post",
        generateBundle(_options, bundle) {
          const shell = bundle["index.html"];
          const landing = bundle["landing.html"];
          if (!shell || !landing || shell.type !== "asset" || landing.type !== "asset") return;
          delete bundle["index.html"];
          delete bundle["landing.html"];
          this.emitFile({ type: "asset", fileName: "app.html", source: shell.source });
          this.emitFile({ type: "asset", fileName: "index.html", source: landing.source });
        },
        configurePreviewServer(server) {
          // `vite preview` mirrors the hosts: "/" is the landing document,
          // every other client route (no file extension) gets the SPA shell.
          server.middlewares.use((incoming, _res, next) => {
            // Node's IncomingMessage, narrowed to what is used: this config's
            // tsconfig carries no Node types.
            const req = incoming as unknown as { url?: string; method?: string; headers: { accept?: string } };
            const path = (req.url ?? "/").split("?")[0];
            const isPage = req.method === "GET" && path !== "/" && path !== "/index.html" && !/\.[a-z0-9]+$/i.test(path);
            if (isPage && (req.headers.accept ?? "").includes("text/html")) {
              req.url = "/app.html" + (req.url ?? "").slice(path.length);
            }
            next();
          });
        },
      },
    ],
    // MapLibre starts its worker as a module worker (lib/maplibreWorker.ts).
    worker: { format: "es" },
    optimizeDeps: {
      // MapLibre ships its worker as a sibling ESM asset. Pre-bundling the
      // package rewrites that URL into Vite's deps cache where the worker does
      // not exist, leaving the weather map without a renderer in dev/tests.
      exclude: ["maplibre-gl"],
    },
    build: {
      rolldownOptions: {
        input: {
          app: "index.html",
          landing: "landing.html",
        },
        output: {
          // Keep the optional Wind mode's map engine out of the feature
          // chunk. Spot mode never downloads either chunk, while Wind mode
          // can cache the comparatively stable vendor payload separately.
          codeSplitting: {
            groups: [
              {
                name: "maplibre",
                test: /node_modules[\\/]maplibre-gl/,
                maxSize: 750_000,
              },
            ],
          },
        },
      },
    },
    define: {
      __INCLUDE_ADMIN__: JSON.stringify(command === "serve" || adminBuild || e2eBuild),
      __ADMIN_DEPLOY__: JSON.stringify(command === "build" && adminBuild && !e2eBuild),
      __CARTO_KEY__: JSON.stringify(cartoKey),
      // The e2e suite exercises the public V3 Windmonate module against mocked
      // endpoints, so its build has the module on whatever the deploy says.
      ...(e2eBuild ? { "import.meta.env.VITE_WIND_CLIMATOLOGY_V3_PUBLIC": JSON.stringify("true") } : {}),
    },
    server: {
      port: 5173,
      open: true,
    },
    test: {
      exclude: ["e2e/**", "node_modules/**"],
      setupFiles: ["src/testSetup.ts"],
      coverage: {
        provider: "v8",
        reporter: ["text", "json-summary", "lcov"],
        thresholds: {
          lines: 50,
          statements: 46,
          branches: 42,
          functions: 35,
        },
      },
    },
  };
});
