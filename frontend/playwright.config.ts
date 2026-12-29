import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  retries: process.env.CI ? 2 : 0,
  // Reference pictures (e2e/map-visual.spec.ts) come from CI's machine via the
  // "Map visual baselines" workflow. On CI a missing one fails instead of
  // being written, else a retry would compare the run against itself.
  updateSnapshots: process.env.CI ? "none" : "missing",
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.04, threshold: 0.25 } },
  use: {
    baseURL: "http://127.0.0.1:4173",
    // Public E2E assertions exercise the German source catalogue. Pin the
    // browser locale so CI runners with an English OS do not select English.
    locale: "de-DE",
    trace: "retain-on-failure",
    // Playwright ≤ 1.62 never applied a top-level `reducedMotion` (the device
    // presets reset it), so every spec was written and verified with motion
    // ON; 1.65 honours it and turned every transition to 0 s. Specs that need
    // reduced motion opt in with `page.emulateMedia` (2026-11-28).
    reducedMotion: "no-preference",
    // The map tile cache (public/tile-sw.js, 2026-12-03) would answer tile
    // requests before `page.route` mocks see them. Specs run without it;
    // e2e/tile-cache.spec.ts allows it to test the cache itself.
    serviceWorkers: "block",
  },
  projects: [
    { name: "chromium-desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "firefox-desktop",
      use: { ...devices["Desktop Firefox"] },
      testMatch: [
        "**/accessibility.spec.ts",
        "**/admin-theme.spec.ts",
        "**/editorial-style.spec.ts",
        "**/help-page.spec.ts",
        "**/public-core.spec.ts",
        "**/search.spec.ts",
      ],
    },
    {
      name: "webkit-desktop",
      use: { ...devices["Desktop Safari"] },
      testMatch: [
        "**/accessibility.spec.ts",
        "**/admin-theme.spec.ts",
        "**/editorial-style.spec.ts",
        "**/help-page.spec.ts",
        "**/public-core.spec.ts",
        "**/search.spec.ts",
      ],
    },
    {
      name: "chromium-mobile",
      use: { ...devices["Pixel 5"] },
      testMatch: [
        "**/accessibility.spec.ts",
        "**/daten-page.spec.ts",
        "**/editorial-style.spec.ts",
        "**/help-page.spec.ts",
        "**/landing-loading.spec.ts",
        "**/public-core.spec.ts",
        "**/public-resilience.spec.ts",
        "**/recommendations.spec.ts",
        "**/search.spec.ts",
        "**/wind-climatology-v3-public.spec.ts",
      ],
    },
  ],
  webServer: {
    command: "npm run build:e2e && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173/impressum",
    reuseExistingServer: !process.env.CI,
  },
});
