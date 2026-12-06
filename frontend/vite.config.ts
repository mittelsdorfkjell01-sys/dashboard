import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";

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
        name: "public-landing-boot-only",
        transformIndexHtml(html, context) {
          if (!adminBuild || !context.filename.endsWith("landing.html")) return html;
          return html
            .replace(
              /\s*<!-- public-landing-boot:start -->[\s\S]*?<!-- public-landing-boot:end -->/g,
              "",
            )
            .replace("/src/landingBootstrap.ts", "/src/main.tsx");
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
        apply: "build",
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
