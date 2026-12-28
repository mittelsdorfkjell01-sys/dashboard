import React, { Suspense, useEffect } from "react";
import ReactDOM from "react-dom/client";
import { useTranslation } from "react-i18next";
import {
  createBrowserRouter,
  Navigate,
  Outlet,
  RouterProvider,
  type RouteObject,
  useLocation,
} from "react-router-dom";
import "./index.css";
import { LenisProvider } from "./lib/lenis";
import ScrollManager from "./components/ScrollManager";
import SpotPageSkeleton from "./components/SpotPageSkeleton";
import Landing from "./pages/Landing";
import NotFound from "./pages/NotFound";
import ErrorBoundary from "./components/ErrorBoundary";
import RouteError from "./components/RouteError";
import { ADMIN_DEPLOY } from "./lib/target";
import { AuthProvider } from "./context/AuthContext";
import SavedNotice from "./components/SavedNotice";
import { PrefsProvider } from "./context/PrefsContext";
import { SpotOriginProvider } from "./context/SpotOriginContext";
import { initializeTheme } from "./lib/theme";
import { installBackGlyphNear } from "./lib/backGlyphNear";
import { registerTileCache } from "./lib/tileCache";
import { allowsPrefetch } from "./lib/mapPrefetch";
import { loadSpotDetailPage, prefetchSpotDetail } from "./lib/spotDetailPrefetch";
// Side-effect import: initialises i18next before the first component renders.
import { DEFAULT_LOCALE, preferredLocale } from "./lib/i18n";

initializeTheme();
installBackGlyphNear();

// A direct Info URL is already a clear request for this spot. Start its small
// public record fetch during app bootstrap, alongside the lazy route chunk,
// instead of waiting for React Router and the page effect to mount.
const initialSpotMatch = window.location.pathname.match(/^\/spot\/([^/]+)(?:\/(?:info|daten))?\/?$/);
if (initialSpotMatch) {
  try {
    prefetchSpotDetail(decodeURIComponent(initialSpotMatch[1]));
  } catch {
    // A malformed encoded slug should fall through to normal route handling.
  }
} else if (!ADMIN_DEPLOY && allowsPrefetch()) {
  // Anywhere else on the public site, fetch the Info page's code once the
  // page is idle (2026-12-24): the first tap on a spot then shows its preview
  // at once instead of waiting for the chunk. About 40 KB compressed.
  const warmSpotPage = () => void loadSpotDetailPage().catch(() => undefined);
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(warmSpotPage, { timeout: 4000 });
  else window.setTimeout(warmSpotPage, 2000);
}

type FrontendBootstrapState = {
  generation: number;
  root?: ReturnType<typeof ReactDOM.createRoot>;
};

// Reuse one React root across Vite entry-module reloads. bootstrap() awaits
// the admin route chunk in dev, so an HMR update can otherwise start a second
// bootstrap before the first one finishes and call createRoot() twice.
const bootstrapGlobal = globalThis as typeof globalThis & {
  __swdFrontendBootstrap?: FrontendBootstrapState;
};
const bootstrapState = (bootstrapGlobal.__swdFrontendBootstrap ??= { generation: 0 });
const bootstrapGeneration = ++bootstrapState.generation;
const rootElement = document.getElementById("app-root") ?? document.getElementById("root");
if (!rootElement) throw new Error("Missing #root element");
const frontendRoot = (bootstrapState.root ??= ReactDOM.createRoot(rootElement));

// /map is the site's one public map (public-map/, 2026-11-19). The old
// two-engine page (pages/MapView.tsx) and wind map were deleted 2026-11-28.
const MapView = React.lazy(() => import("./public-map/PublicMap"));
const SpotDetailPage = React.lazy(loadSpotDetailPage);
/** Until its code is in, a spot page shows its own grey placeholders, not
 *  the generic loading line (2026-12-24). */
function SpotDetail() {
  return (
    <Suspense fallback={<SpotPageSkeleton />}>
      <SpotDetailPage />
    </Suspense>
  );
}
const RegionDetail = React.lazy(() => import("./pages/RegionDetail"));
const SearchResults = React.lazy(() => import("./pages/SearchResults"));
const Impressum = React.lazy(() => import("./pages/Impressum"));
const Datenschutz = React.lazy(() => import("./pages/Datenschutz"));
const Fragen = React.lazy(() => import("./pages/Fragen"));
const Kontakt = React.lazy(() => import("./pages/Kontakt"));
const Nutzungsbedingungen = React.lazy(() => import("./pages/Nutzungsbedingungen"));
const Auth = React.lazy(() => import("./pages/Auth"));
const AccountAccess = React.lazy(() => import("./pages/AccountAccess"));
const AccountLayout = React.lazy(() => import("./pages/account/AccountLayout"));
const Profil = React.lazy(() => import("./pages/account/Profil"));
const Favoriten = React.lazy(() => import("./pages/account/Favoriten"));
const BesuchteSpots = React.lazy(() => import("./pages/account/BesuchteSpots"));
const MeineSpots = React.lazy(() => import("./pages/account/MeineSpots"));
const Einstellungen = React.lazy(() => import("./pages/account/Einstellungen"));
const Ausruestung = React.lazy(() => import("./pages/account/Ausruestung"));

function RouteFallback() {
  const { t } = useTranslation();
  return <div role="status" className="grid min-h-[40vh] place-items-center text-ui text-muted">{t("common.loading")}</div>;
}

/**
 * The matched route, remounted when the language changes.
 *
 * Components that call `t()` re-render on their own, but plenty of copy is
 * built outside React (label maps, date formatting) or cached in `useMemo`
 * without the language as a dependency. Remounting the page once per switch
 * is what guarantees nothing keeps the previous language; it is a rare,
 * deliberate action, and data comes back instantly from the SWR cache.
 */
function LocaleOutlet() {
  const { i18n } = useTranslation();
  const admin = useLocation().pathname.startsWith("/admin");
  // The admin answers German; leaving it restores the reader's own language.
  useEffect(() => {
    const wanted = admin ? DEFAULT_LOCALE : preferredLocale();
    if (i18n.resolvedLanguage !== wanted) void i18n.changeLanguage(wanted);
  }, [admin, i18n]);
  return <Outlet key={i18n.resolvedLanguage} />;
}

// A deploy replaces every hashed chunk file; a tab left open across that
// deploy still references the old filenames. The next lazy import (a route,
// or LocatorMap loading as it scrolls into view) 404s, Vite's import()
// wrapper dispatches this event, and — left unhandled — the rejected import
// surfaces as an uncaught render error that trips the top-level ErrorBoundary
// over what a reload fixes in place. The sessionStorage guard stops a reload
// loop if the asset is actually missing for good.
//
// Leaving the page also fails imports: Firefox and WebKit abort a chunk still
// in flight when the next document takes over, and Vite reports that as the
// same event. Reloading then would cancel the very navigation that is under
// way and drop the visitor back on the page they left (2026-12-14).
let leavingPage = false;
window.addEventListener("beforeunload", () => { leavingPage = true; });
window.addEventListener("pagehide", () => { leavingPage = true; });
window.addEventListener("pageshow", () => { leavingPage = false; });
window.addEventListener("vite:preloadError", (event) => {
  if (leavingPage) {
    event.preventDefault();
    return;
  }
  const key = "swd-preload-reload";
  const now = Date.now();
  const previousAttempt = Number(sessionStorage.getItem(key) ?? 0);
  // Let a genuinely persistent asset failure reach the route fallback instead
  // of entering a reload loop. A later deployment gets a fresh recovery try.
  if (Number.isFinite(previousAttempt) && now - previousAttempt < 10_000) return;
  // Vite otherwise rethrows the rejected lazy import after this listener,
  // briefly rendering RouteError even though the reload already started.
  event.preventDefault();
  // WebKit aborts the chunk as the next navigation starts, before
  // beforeunload or pagehide (2026-12-27, e2e help-page flake 4 in 30): a
  // reload at once cancelled that navigation. Wait a moment; a page that is
  // being left is gone by then, a stale one still reloads.
  window.setTimeout(() => {
    if (leavingPage) return;
    sessionStorage.setItem(key, String(now));
    window.location.reload();
  }, 1000);
});

// The admin back office is code-split behind a build flag: the public build
// (surfwinddata.com) never imports ./adminRoutes, so none of the admin UI ships.
// The admin build (dashboardsurfwind.vercel.app, VITE_INCLUDE_ADMIN=true) pulls it in and
// opens the dashboard at "/". See lib/target.ts.
async function bootstrap() {
  // The admin-only deployment redirects "/" into the dashboard but keeps every
  // other public route mounted, so "Öffentliche Vorschau" for a spot or a
  // region resolves on the admin domain instead of 404-ing (the public build
  // lives on a separate domain; the admin cannot link across).
  const routes: RouteObject[] = [
    { path: "/", element: ADMIN_DEPLOY ? <Navigate to="/admin" replace /> : <Landing /> },
    { path: "/map", element: <MapView /> },
    { path: "/search", element: <SearchResults /> },
    { path: "/spot/:spotName", element: <SpotDetail /> },
    { path: "/spot/:spotName/info", element: <SpotDetail /> },
    { path: "/spot/:spotName/daten", element: <SpotDetail /> },
    { path: "/region/:slug", element: <RegionDetail /> },
    { path: "/impressum", element: <Impressum /> },
    { path: "/datenschutz", element: <Datenschutz /> },
    { path: "/faq", element: <Fragen /> },
    { path: "/fragen", element: <Fragen /> },
    // Contact is its own page again: it is a destination in the site menu and
    // a thing to do, not a section at the foot of a long help page. The
    // project background stays a section of that page, so its old URL still
    // redirects there instead of 404-ing.
    { path: "/kontakt", element: <Kontakt /> },
    { path: "/ueber-uns", element: <Navigate to="/fragen#projekt" replace /> },
    { path: "/nutzungsbedingungen", element: <Nutzungsbedingungen /> },
    { path: "/anmelden", element: <Auth /> },
    { path: "/bestaetigen", element: <AccountAccess /> },
    { path: "/passwort-zuruecksetzen", element: <AccountAccess /> },
    {
      path: "/konto",
      element: <AccountLayout />,
      children: [
        { index: true, element: <Navigate to="/konto/profil" replace /> },
        { path: "profil", element: <Profil /> },
        { path: "favoriten", element: <Favoriten /> },
        { path: "besucht", element: <BesuchteSpots /> },
        { path: "spots", element: <MeineSpots /> },
        { path: "einstellungen", element: <Einstellungen /> },
        { path: "setup", element: <Ausruestung /> },
      ],
    },
  ];

  if (__INCLUDE_ADMIN__) {
    routes.push(...(await import("./adminRoutes")).default);
  }

  // A newer HMR evaluation owns the shared root now. Do not let this older,
  // asynchronously resumed bootstrap replace its router.
  if (bootstrapGeneration !== bootstrapState.generation) return;

  // Unknown paths (including /admin on the public build, where the admin routes
  // aren't registered) render a real 404 instead of a silent redirect home.
  routes.push({ path: "*", element: <NotFound /> });

  // Every route gets a render-error fallback instead of a blank screen.
  for (const r of routes) if (!r.errorElement) r.errorElement = <RouteError />;

  // Pathless root layout: mounts ScrollManager inside the router (owns route
  // scroll-reset + hash anchors under Lenis) and renders the matched route.
  const router = createBrowserRouter([
    {
      element: (
        <SpotOriginProvider>
          <>
            <ScrollManager />
            <SavedNotice />
            <Suspense fallback={<RouteFallback />}>
              <LocaleOutlet />
            </Suspense>
          </>
        </SpotOriginProvider>
      ),
      errorElement: <RouteError />,
      children: routes,
    },
  ]);
  frontendRoot.render(
    <React.StrictMode>
      <ErrorBoundary>
        <AuthProvider>
          <PrefsProvider>
            <LenisProvider>
              <RouterProvider router={router} />
            </LenisProvider>
          </PrefsProvider>
        </AuthProvider>
      </ErrorBoundary>
    </React.StrictMode>
  );
}

void bootstrap();
// Map tiles stay in the browser between visits (public/tile-sw.js).
registerTileCache();
