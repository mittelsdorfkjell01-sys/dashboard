const bootImage = document.querySelector<HTMLImageElement>("#landing-boot-hero img");

async function startApplication() {
  if (bootImage) {
    try {
      await Promise.race([
        bootImage.decode(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 1_200)),
      ]);
    } catch {
      // The React fallback field remains usable when the static asset fails.
    }
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    // Keep React's overlay out of the hero's first presentation window. The
    // HTML preload already runs the data request in parallel, so this protects
    // LCP without postponing the landing catalogue request.
    await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
  }
  await import("./main");
}

void startApplication();
