import { useLocation, useSearchParams } from "react-router-dom";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import LandingHeader from "../components/LandingHeader";
import LandingHero from "../components/LandingHero";
import MobileSearchTrigger from "../components/MobileSearchTrigger";
import RecommendationRow from "../components/RecommendationRow";
import LandingRegionRow from "../components/LandingRegionRow";
import Pagination from "../components/Pagination";
import SpotCard from "../components/SpotCard";
import Footer from "../components/Footer";
import { ErrorBanner } from "../components/AsyncStates";
import LandingFilters from "../components/LandingFilters";
import { useLandingSpots, useSpots } from "../lib/hooks";
import MapPill from "../components/MapPill";
import { spotMapHref } from "../weather-map/fieldUrlState";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";

type SortMode = "recommended" | "az";

// The recommendation surfaces serve every sport plus the cross-sport aggregate;
// "all" (no sport filter) ranks each spot by the single sport it is best for.
const AGGREGATE_SPORT = "all";

/** Spots per page of the "Alle Spots" list: fills 2, 3 and 5 columns evenly
 *  and stays inside Baymard's 15–30 range for mobile (2026-12-07). */
const PAGE_SIZE = 30;
/** Anchor the pagination links jump to; ScrollManager owns the scroll. */
const SPOTS_ANCHOR = "spots";

function parsePage(value: string | null): number {
  const page = Number.parseInt(value ?? "", 10);
  return Number.isFinite(page) && page >= 1 ? page : 1;
}

const SearchBar = lazy(() => import("../components/SearchBar"));
const MobileSearchSheet = lazy(() => import("../components/MobileSearchSheet"));
const PublicMap = lazy(() => import("../public-map/PublicMap"));

/**
 * The site's one map, embedded on the landing page (2026-12-02): all spots,
 * Spots only and without the mode switch since 2026-12-06 (before Spots /
 * Wind / Wellen). MapLibre and its tiles are heavy, so the map
 * only mounts once its frame comes near the viewport; until then the frame
 * holds its height, so nothing below jumps.
 */
function LandingMap({ title }: { title: string }) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || near) return;
    if (!("IntersectionObserver" in window)) { setNear(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { setNear(true); observer.disconnect(); }
    }, { rootMargin: "400px 0px" });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [near]);
  return (
    <section className="mx-auto w-full max-w-page px-4 pt-12 sm:px-8" aria-label={title}>
      <h2 className="text-lead font-semibold text-ink">{title}</h2>
      <div
        ref={frameRef}
        className="relative mt-6 h-[440px] overflow-hidden rounded-card border border-line sm:h-[560px]"
        data-lenis-prevent
      >
        {near ? (
          <Suspense fallback={<div className="h-full w-full animate-pulse bg-band" />}>
            <PublicMap embedded={{ spotsOnly: true }} />
          </Suspense>
        ) : (
          <div className="h-full w-full bg-band" />
        )}
      </div>
    </section>
  );
}
/**
 * "surfwind data" landing. Two parts that flow into each other on scroll:
 *  1. A full-screen hero photo carrying the header and the search bar.
 *  2. An extended white section below, paged (2026-12-07):
 *     - page 1: the discovery rows — Aktuelle Top-Spots, Für nächste Woche
 *       vormerken, Interessante Regionen, the map, World Class, Eine Reise
 *       wert — then the page numbers;
 *     - page 2 onwards: only the spot list, 30 per page, no rows, no map.
 *     A–Z order (or no discovery rows) starts the list on page 1.
 *  A rounded white sheet rises over the hero's bottom for a seamless hand-off.
 */
export default function Landing() {
  const { t } = useTranslation();
  const location = useLocation();
  const { user } = useAuth();
  useEffect(() => {
    const bootHero = document.getElementById("landing-boot-hero");
    return () => {
      // StrictMode runs an extra development cleanup while the URL is still
      // `/`; only remove the boot layer after a real navigation away.
      if (window.location.pathname !== "/") bootHero?.remove();
    };
  }, []);
  // Global landing filters (opened from the "Filter" panel, top-right). "" = no
  // constraint on that axis; sort defaults to "recommended".
  const [filterSport, setFilterSport] = useState<string>("");
  const [filterLevel, setFilterLevel] = useState<string>("");
  const [sortMode, setSortMode] = useState<SortMode>("recommended");
  // Signed-in only: rank like a logged-out visitor (ignore the rider profile).
  const [ignorePersonalization, setIgnorePersonalization] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const page = parsePage(searchParams.get("page"));
  // A chosen sport feeds the rows directly; "Alle Sportarten" ranks the
  // cross-sport aggregate. Only kitesurf is truly personalized (rider band);
  // other sports use level offsets, and the aggregate is always anonymous.
  const rowSport = filterSport || AGGREGATE_SPORT;
  const personalized = Boolean(user) && !ignorePersonalization;
  // The discovery rows only make sense in "recommended" order; they fill
  // page 1, and the plain list starts on page 2.
  const showRows = sortMode === "recommended";
  const [currentRecommendationsVisible, setCurrentRecommendationsVisible] = useState(true);
  // Remember where the map is opened from, so its close button can return here.
  const from = location.pathname + location.search;
  // Mobile search sheet (Airbnb-style full-screen flow); desktop keeps the
  // inline SearchBar dropdown. The sheet is a full-screen overlay that locks
  // body scroll while open, so we deliberately do NOT scroll to the top when
  // opening: the visitor stays exactly where they were and, on close, keeps
  // scrolling from that same point.
  const [searchOpen, setSearchOpen] = useState(false);
  // Once the hero search reaches the header line it hands over to the header:
  // it folds into the lupe (mobile) / compact pill (desktop) instead of
  // scrolling up over the fixed bar. The header reports its single dock point
  // (`onDockedChange`), so the hide and the fold start in the same commit.
  const [heroSearchDocked, setHeroSearchDocked] = useState(false);
  const [mobileSearchLoaded, setMobileSearchLoaded] = useState(false);
  const mobileSearchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const desktopSearch = useDesktopViewport();
  const openSearch = (trigger: HTMLButtonElement) => {
    mobileSearchTriggerRef.current = trigger;
    setMobileSearchLoaded(true);
    setSearchOpen(true);
  };

  // Warm the search-sheet chunk on idle so the first tap — from the hero pill or
  // the docked header lupe — opens instantly, with no lazy-chunk stall before
  // the slide-up begins.
  useEffect(() => {
    const preload = () => void import("../components/MobileSearchSheet");
    const idle = window as typeof window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (idle.requestIdleCallback) {
      const id = idle.requestIdleCallback(preload);
      return () => idle.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(preload, 1200);
    return () => window.clearTimeout(timer);
  }, []);

  // First paint is a bounded bundle: 24 alphabetic cards plus any curated hero
  // records. The 500-row catalogue is fetched only once a list page is shown
  // or a filter/sort applies, keeping payload, DB serialization and React work
  // off the critical path of page 1.
  const landing = useLandingSpots();
  const anyFilterActive = Boolean(filterSport) || Boolean(filterLevel);
  const listOnFirstPage = !showRows;
  const fullCatalogueEnabled = page > 1 || listOnFirstPage || anyFilterActive;
  const fullCatalogue = useSpots({ limit: 500 }, fullCatalogueEnabled);
  const fullCatalogueData = fullCatalogueEnabled && !landing.stale && !fullCatalogue.stale && !fullCatalogue.error
    ? fullCatalogue.data : null;
  const spots = useMemo(
    () => fullCatalogueData ?? landing.data?.spots ?? [],
    [fullCatalogueData, landing.data],
  );
  const catalogueTotal = landing.data?.total ?? spots.length;
  const spotsLoading = landing.loading || (fullCatalogueEnabled && fullCatalogue.loading && !fullCatalogue.data);
  const spotsError = spots.length === 0 ? (landing.error ?? fullCatalogue.error) : undefined;
  const reloadSpots = fullCatalogueEnabled ? fullCatalogue.reload : landing.reload;
  // "Alle Spots" grid honours the global filters: sport membership + level,
  // then sort (recommended = catalogue order, or A–Z by name).
  const gridSpots = useMemo(() => {
    let list = spots;
    if (filterSport) list = list.filter((spot) => (spot.sports ?? []).includes(filterSport));
    if (filterLevel) list = list.filter((spot) => (spot.level ?? []).includes(filterLevel));
    if (sortMode === "az") list = [...list].sort((a, b) => a.name.localeCompare(b.name, "de"));
    return list;
  }, [spots, filterSport, filterLevel, sortMode]);
  // Count for the filter dialog's confirm button: exact once the full catalogue
  // backs the grid, the catalogue total otherwise, unknown while loading.
  const listCount = fullCatalogueData ? gridSpots.length : catalogueTotal;
  const filterResultCount = spotsLoading ? null : fullCatalogueEnabled ? gridSpots.length : catalogueTotal;

  // Pages: with the discovery rows, page 1 holds them and the list runs from
  // page 2; without them (A–Z) the list starts on page 1.
  const listPages = Math.ceil(listCount / PAGE_SIZE);
  const totalPages = listOnFirstPage ? Math.max(1, listPages) : listPages + 1;
  const currentPage = Math.min(page, totalPages);
  const showSections = !listOnFirstPage && currentPage === 1;
  const listIndex = listOnFirstPage ? currentPage - 1 : currentPage - 2;
  const pageSpots = showSections ? [] : gridSpots.slice(listIndex * PAGE_SIZE, (listIndex + 1) * PAGE_SIZE);
  const pageHref = (target: number) => {
    const params = new URLSearchParams(searchParams);
    if (target <= 1) params.delete("page");
    else params.set("page", String(target));
    const query = params.toString();
    return `/${query ? `?${query}` : ""}#${SPOTS_ANCHOR}`;
  };
  // A changed filter or order starts again on the first page.
  const resetPage = () => {
    if (page === 1) return;
    const params = new URLSearchParams(searchParams);
    params.delete("page");
    setSearchParams(params, { replace: true });
  };

  return (
    // `landing-ink` rebinds the ink tokens to the brand petrol for this page
    // only (see index.css) — the start page's dark type is the switch blue,
    // every other page keeps the warm near-black.
    <div className="landing-ink relative">
      <LandingHeader sticky showMenu onMobileSearch={openSearch} onDockedChange={setHeroSearchDocked} />

      {/* 1 — Hero screen. The hero image sits at z-0 (a positioned descendant, so
          it paints above the page's white background but below the search bar).
          No `isolate` here — an isolated stacking context would trap the search
          bar (z-modal) *below* the portal scrim (z-scrim), so clicking "Wann" would
          hit the scrim and close instead of switching the panel. */}
      {/* `svh`, not `dvh`: the small-viewport height is fixed, so when iOS
          Safari's URL bar collapses on scroll the hero does NOT grow and its
          object-cover crop does NOT rescale — the photo stays steady (no
          zoom-in) and the page stops reflowing every scroll frame (no stutter).
          The old `dvh` recalculated continuously as the chrome animated. */}
      <section className="relative flex min-h-[92svh] flex-col overflow-hidden sm:min-h-[100svh]">
        <LandingHero spots={spots} ready={Boolean(landing.data)} />

        <h1 className="sr-only">
          {t("search.landingH1")}
        </h1>

        <div className="flex-1" />

        {/* Search — vertically centered in the desktop hero. On mobile it is the search
            entry and docks into the header once scrolled (see LandingHeader);
            the inline SearchBar dropdown takes over from sm. */}
        <div className="flex justify-center px-4 pb-32 sm:absolute sm:inset-0 sm:items-center sm:px-6 sm:pb-0">
          <div id="landing-search" className="relative z-modal w-full max-w-content">
            <span data-landing-header-sentinel aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px" />
            {/* Mobile pill; hidden (kept in layout) while the sheet is open. At
                the header line it disappears at once and the header lupe fades
                in (no fold on phones since 2026-12-06 — desktop only). */}
            <div
              data-landing-search-fold
              className={`sm:hidden ${searchOpen ? "invisible" : ""} ${
                heroSearchDocked
                  ? "invisible pointer-events-none opacity-0"
                  : "opacity-100 transition-opacity duration-base"
              }`}
            >
              <MobileSearchTrigger onClick={openSearch} label={t("search.searchNow")} />
            </div>
            {/* Desktop bar: same hand-off, folding into the header pill. */}
            <div
              data-landing-search-fold
              className={`hidden sm:block ${
                heroSearchDocked ? "invisible pointer-events-none" : ""
              }`}
            >
              {desktopSearch && (
                <Suspense fallback={<div aria-hidden className="h-14 w-full rounded-card bg-surface/90 shadow-float" />}>
                  <SearchBar />
                </Suspense>
              )}
            </div>
          </div>
        </div>
      </section>

      {mobileSearchLoaded && (
        <Suspense fallback={null}>
          <MobileSearchSheet
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            returnFocusRef={mobileSearchTriggerRef}
          />
        </Suspense>
      )}

      {/* 2 — Extended white section, paged. Page 1: the discovery rows, the
          map and the editorial rows; page 2 onwards: only the spot list. The
          rounded sheet rises over the hero for a seamless transition. */}
      <section id={SPOTS_ANCHOR} className="relative z-10 -mt-5 rounded-t-card bg-page">
        <div className="mx-auto w-full max-w-page px-4 pt-10 sm:px-10">
          {/* Header row: the page's first heading on the left and the filter
              icon on the right, on the same line. The single "Filter" button
              opens a centred dialog with sort + sport + level (+ a
              personalization toggle when signed in). Sport applies to the rows
              and the list; level narrows the list. */}
          <div className="mb-6 flex min-h-11 items-center justify-between gap-4">
            {showSections ? (
              currentRecommendationsVisible ? (
                <h2 className="text-lead font-semibold text-ink">
                  {t("recommendations.topTitle")}
                </h2>
              ) : (
                <span aria-hidden />
              )
            ) : (
              <h2 className="text-lead font-semibold text-ink">{t("recommendations.allSpots")}</h2>
            )}
            <LandingFilters
              sort={sortMode}
              onSort={(value) => { resetPage(); setSortMode(value); }}
              sport={filterSport}
              onSport={(value) => { resetPage(); setFilterSport(value); }}
              level={filterLevel}
              onLevel={(value) => { resetPage(); setFilterLevel(value); }}
              resultCount={filterResultCount}
              showPersonalization={Boolean(user)}
              ignorePersonalization={ignorePersonalization}
              onIgnorePersonalization={setIgnorePersonalization}
              onReset={() => {
                resetPage();
                setSortMode("recommended");
                setFilterSport("");
                setFilterLevel("");
              }}
            />
          </div>

          {showSections && (
            <>
              <RecommendationRow
                title={t("recommendations.topTitle")}
                surface="now"
                sport={rowSport}
                personalized={personalized}
                hideHeader
                onVisibilityChange={setCurrentRecommendationsVisible}
              />
              <RecommendationRow
                title={t("recommendations.nextWeekTitle")}
                surface="next_week"
                sport={rowSport}
                personalized={personalized}
                className="mt-12"
                defer
              />
              <LandingRegionRow sport={rowSport} className="mt-12" />
            </>
          )}
        </div>

        {showSections && <LandingMap title={t("recommendations.map")} />}

        <div className={`mx-auto max-w-page px-4 pb-16 sm:px-8 ${showSections ? "pt-12" : ""}`}>
          {showSections && (
            <>
              <RecommendationRow
                title={t("recommendations.worldClassTitle")}
                surface="season"
                tier="world_class"
                sport={rowSport}
                personalized={false}
                defer
              />
              <RecommendationRow
                title={t("recommendations.worthTripTitle")}
                surface="season"
                tier="worth_trip"
                sport={rowSport}
                personalized={false}
                className="mt-12"
                defer
              />
            </>
          )}

          {!showSections && (
            <>
              {landing.stale && !fullCatalogueData && (
                <p role="status" className="text-ui text-muted">{t("search.spotsSavedFallback")}</p>
              )}

              {spotsError && spots.length === 0 && (
                <div className="max-w-2xl">
                  <ErrorBanner
                    title={t("search.spotsUnreachable")}
                    message={spotsError}
                    onRetry={reloadSpots}
                  />
                </div>
              )}

              {spotsLoading && pageSpots.length === 0 && (
                <div className="grid auto-rows-fr grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-10 lg:grid-cols-5" aria-hidden>
                  {Array.from({ length: 10 }).map((_, index) => (
                    <div key={index} className="aspect-video animate-pulse rounded-card bg-band" />
                  ))}
                </div>
              )}

              {pageSpots.length > 0 && (
                <div className="grid auto-rows-fr grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-10 lg:grid-cols-5">
                  {pageSpots.map((spot) => (
                    <SpotCard key={spot.id} spot={spot} eager={false} />
                  ))}
                </div>
              )}

              {anyFilterActive && gridSpots.length === 0 && spots.length > 0 && (
                <p className="text-body text-muted">{t("search.noSpotsForSelection")}</p>
              )}
            </>
          )}

          <Pagination className="mt-12" page={currentPage} total={totalPages} hrefFor={pageHref} />
        </div>
      </section>

      {/* Mobile: floating map access, bottom-centre — mirrors the results page's
          "Karte" pill instead of a fixed icon in the topspots row header. Its
          semantic page colours follow the surrounding background in both
          themes; elevation keeps the control distinct from the content.
          It appears once the hero search has docked into the header: over
          the hero the search is the one entry, and the pill used to sit on
          the first row heading at the fold (review F5, 2026-12-05). */}
      {heroSearchDocked && (
        <MapPill to={spotMapHref()} state={{ from }} className="text-ink lg:hidden" />
      )}

      <Footer />
    </div>
  );
}
