/**
 * Registers the map tile cache (public/tile-sw.js, 2026-12-03). It only
 * handles map tiles; everything else passes through. Production builds only,
 * after the page has loaded, so it never competes with the first paint.
 */
export function registerTileCache() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const register = () => { navigator.serviceWorker.register("/tile-sw.js").catch(() => undefined); };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
