import { useLocation } from "react-router-dom";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import LandingHeader from "../components/LandingHeader";
import LandingHero from "../components/LandingHero";
import MobileSearchTrigger from "../components/MobileSearchTrigger";
import RecommendationRow from "../components/RecommendationRow";
import SpotCard from "../components/SpotCard";
import Footer from "../components/Footer";
import { ErrorBanner } from "../components/AsyncStates";
import LandingFilters from "../components/LandingFilters";
import { useLandingSpotPage, useLandingSpots } from "../lib/hooks";
import MapPill from "../components/MapPill";
import { spotMapHref } from "../weather-map/fieldUrlState";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { useAuth } from "../context/AuthContext";
import { useHistoryEntryState } from "../lib/historyEntry";
import { useSetLandingSpotOriginsMixed } from "../context/SpotOriginContext";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "../lib/icons";

type SortMode = "recommended" | "az";

// The recommendation surfaces serve every sport plus the cross-sport aggregate;
// "all" (no sport filter) ranks each spot by the single sport it is best for.
const AGGREGATE_SPORT = "all";
// "Aktuelle Topspots" and "Für nächste Woche vormerken" list every qualifying
// spot up to three full rows of the five-column grid, strongest first.
const LANDING_ROW_TILES = 15;

/** ISO week (1-53) for a date, used to build the climatology "next weeks" window. */
function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

const SearchBar = lazy(() => import("../components/SearchBar"));
const SearchPanel = lazy(() => import("../components/search/SearchPanel"));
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
type LandingPageItem = number | "leading-gap" | "trailing-gap";

function landingPageItems(current: number, total: number): LandingPageItem[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

  const items: LandingPageItem[] = [1];
  const first = Math.max(2, current - 1);
  const last = Math.min(total - 1, current + 1);
  if (first > 2) items.push("leading-gap");
  for (let page = first; page <= last; page += 1) items.push(page);
  if (last < total - 1) items.push("trailing-gap");
  items.push(total);
  return items;
}

/**
 * "surfwind data" landing. Two parts that flow into each other on scroll:
 *  1. A full-screen hero photo carrying the header, the search bar and the
 *     "aktuelle Top Spots" row.
 *  2. An extended white section below (no hero photo) with all spots shown as
 *     Airbnb-style cards. A rounded white sheet rises over the hero's bottom for
 *     a seamless hand-off.
 */
export default function Landing() {
  const { t } = useTranslation();
  const location = useLocation();
  const { user } = useAuth();
  // Global landing filters (opened from the "Filter" panel, top-right). "" = no
  // constraint on that axis; sort defaults to "recommended". These and the
  // catalogue page belong to the history entry: stepping back from a spot
  // returns to the same page and filters (2026-12-10), a new visit starts fresh.
  const [filterSport, setFilterSport] = useHistoryEntryState<string>("landing.sport", "");
  const [filterLevel, setFilterLevel] = useHistoryEntryState<string>("landing.level", "");
  const [sortMode, setSortMode] = useHistoryEntryState<SortMode>("landing.sort", "recommended");
  // Signed-in only: rank like a logged-out visitor (ignore the rider profile).
  const [ignorePersonalization, setIgnorePersonalization] = useHistoryEntryState("landing.ignorePersonalization", false);
  // Climatology "next ~2 months" window for the last recommendation row.
  const nextWeeks = useMemo(() => {
    const start = isoWeek(new Date());
    return `${start}-${Math.min(52, start + 8)}`;
  }, []);
  // A chosen sport feeds the rows directly; "Alle Sportarten" ranks the
  // cross-sport aggregate. Only kitesurf is truly personalized (rider band);
  // other sports use level offsets, and the aggregate is always anonymous.
  const rowSport = filterSport || AGGREGATE_SPORT;
  const personalized = Boolean(user) && !ignorePersonalization;
  // The three recommendation rows only make sense in "recommended" order.
  const showRows = sortMode === "recommended";
  const [currentRecommendationsVisible, setCurrentRecommendationsVisible] = useState(true);
  // Remember where the map is opened from, so its close button can return here.
  const from = location.pathname + location.search;
  const [cataloguePage, setCataloguePage] = useHistoryEntryState("landing.page", 1);
  const spotListHeadingRef = useRef<HTMLHeadingElement | null>(null);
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
    const preload = () => void import("../components/search/SearchPanel");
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
  // records. Further pages are fetched only when requested.
  const landing = useLandingSpots();
  const setLandingOriginsMixed = useSetLandingSpotOriginsMixed();
  useEffect(() => {
    if (landing.data) {
      setLandingOriginsMixed(Boolean(landing.data.origins_mixed));
    }
  }, [landing.data?.version, landing.data?.origins_mixed, setLandingOriginsMixed]);
  const anyFilterActive = Boolean(filterSport) || Boolean(filterLevel);
  const filteredCatalogue = anyFilterActive || sortMode === "az";
  const landingPageQuery = filteredCatalogue
    ? {
        page: cataloguePage,
        version: landing.data?.version,
        sort: sortMode,
        ...(filterSport ? { sport: filterSport } : {}),
        ...(filterLevel ? { level: filterLevel } : {}),
      }
    : cataloguePage > 1
      ? { page: cataloguePage, version: landing.data?.version, sort: "recommended" as const }
      : null;
  const requestedPage = useLandingSpotPage(landingPageQuery);
  const currentPageData = landingPageQuery ? requestedPage.data : landing.data;
  const pageSpots = currentPageData?.spots ?? [];
  const catalogueTotal = currentPageData?.total ?? landing.data?.total ?? 0;
  const pageSize = currentPageData?.page_size ?? landing.data?.page_size ?? 24;
  const pageCount = filteredCatalogue
    ? Math.max(1, Math.ceil(catalogueTotal / pageSize))
    : Math.max(
        1,
        1 + Math.ceil(Math.max(0, catalogueTotal - (landing.data?.spots.length ?? 0)) / pageSize),
      );
  const spotsLoading = landingPageQuery ? requestedPage.loading : landing.loading;
  const spotsError = landingPageQuery ? requestedPage.error : landing.error;
  const spotsStale = landingPageQuery ? requestedPage.stale : landing.stale;
  const reloadSpots = landingPageQuery ? requestedPage.reload : landing.reload;
  const filterResultCount = spotsLoading ? null : catalogueTotal;

  const changePage = (page: number) => {
    if (page === cataloguePage || page < 1 || page > pageCount) return;
    setCataloguePage(page);
    requestAnimationFrame(() => {
      spotListHeadingRef.current?.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
    });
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
        <LandingHero spots={landing.data?.spots ?? []} />

        <h1 className="sr-only">
          {t("search.landingH1")}
        </h1>

        <div className="flex-1" />

        {/* Search — low in the hero on phones, vertically centred on larger
            screens (restored 2026-12-20, as before the tabbed panel). On
            mobile it is the search entry and docks into the header once
            scrolled (see LandingHeader). */}
        <div className="flex justify-center px-4 pb-32 sm:pointer-events-none sm:absolute sm:inset-0 sm:items-center sm:px-6 sm:pb-0">
          <div id="landing-search" className="pointer-events-auto relative z-modal w-full max-w-content">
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
                <Suspense fallback={<div aria-hidden className="hero-glass h-11 w-full rounded-full" />}>
                  <SearchBar />
                </Suspense>
              )}
            </div>
          </div>
        </div>
      </section>

      {mobileSearchLoaded && (
        <Suspense fallback={null}>
          <SearchPanel
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            returnFocusRef={mobileSearchTriggerRef}
          />
        </Suspense>
      )}

      {/* 2 — Extended white section: aktuelle Top Spots (moved here onto the
          white background) + all spots as Airbnb-style cards. The rounded sheet
          rises over the hero for a seamless transition. */}
      <section className="relative z-10 -mt-5 rounded-t-card bg-page">
        <div className="mx-auto w-full max-w-page px-4 pt-10 sm:px-10">
          {/* Header row: the first-row heading (recommended mode) on the left
              and the filter icon on the right, on the same line. In A–Z mode the
              ranked rows are hidden, so only the filter icon remains. The single
              "Filter" button opens a centred dialog with sort + sport + level (+ a
              personalization toggle when signed in). Sport applies to the rows
              and the "Alle Spots" grid; level narrows the grid. */}
          <div className="mb-6 flex min-h-11 items-center justify-between gap-4">
            {showRows && currentRecommendationsVisible ? (
              <h2 className="text-lead font-semibold text-ink">
                {t("recommendations.currentTitle")}
              </h2>
            ) : (
              <span aria-hidden />
            )}
            <LandingFilters
              sort={sortMode}
              onSort={(value) => {
                setSortMode(value);
                setCataloguePage(1);
              }}
              sport={filterSport}
              onSport={(value) => {
                setFilterSport(value);
                setCataloguePage(1);
              }}
              level={filterLevel}
              onLevel={(value) => {
                setFilterLevel(value);
                setCataloguePage(1);
              }}
              resultCount={filterResultCount}
              showPersonalization={Boolean(user)}
              ignorePersonalization={ignorePersonalization}
              onIgnorePersonalization={setIgnorePersonalization}
              onReset={() => {
                setSortMode("recommended");
                setFilterSport("");
                setFilterLevel("");
              }}
            />
          </div>

          {showRows && (
            <>
              <RecommendationRow
                title={t("recommendations.currentTitle")}
                surface="now"
                sport={rowSport}
                personalized={personalized}
                hideHeader
                defer
                maxTiles={LANDING_ROW_TILES}
                onVisibilityChange={setCurrentRecommendationsVisible}
              />
              <RecommendationRow
                title={t("recommendations.nextWeekTitle")}
                surface="next_week"
                sport={rowSport}
                personalized={personalized}
                className="mt-12"
                defer
                maxTiles={LANDING_ROW_TILES}
              />
              <RecommendationRow
                title={t("recommendations.seasonTitle")}
                surface="season"
                sport={rowSport}
                personalized={personalized}
                weeks={nextWeeks}
                className="mt-12"
                defer
              />
            </>
          )}
        </div>

        <LandingMap title={t("recommendations.map")} />

        <div className="mx-auto max-w-page px-4 pb-16 pt-12 sm:px-8">
          <h2
            ref={spotListHeadingRef}
            className="scroll-mt-24 text-lead font-semibold text-ink"
          >
            {t("recommendations.allSpots")}
          </h2>
          {spotsStale && (
            <p role="status" className="mt-2 text-ui text-muted">{t("search.spotsSavedFallback")}</p>
          )}

          {spotsLoading && pageSpots.length === 0 && (
            <p role="status" className="mt-6 text-ui text-muted">{t("common.loading")}</p>
          )}

          {spotsError && pageSpots.length === 0 && (
            <div className="mt-6 max-w-2xl">
              <ErrorBanner
                title={t("search.spotsUnreachable")}
                message={spotsError}
                onRetry={reloadSpots}
              />
            </div>
          )}

          {pageSpots.length > 0 && (
            <div className="mt-6 grid auto-rows-fr grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-10 lg:grid-cols-5">
              {pageSpots.map((spot) => (
                <SpotCard key={spot.id} spot={spot} eager={false} />
              ))}
            </div>
          )}

          {filteredCatalogue && !spotsLoading && catalogueTotal === 0 && (
            <p className="mt-6 text-body text-muted">{t("search.noSpotsForSelection")}</p>
          )}

          {pageCount > 1 && (
            <nav
              className="mt-10 flex flex-wrap items-center justify-center gap-2"
              aria-label={t("landingPages.label")}
            >
              <button
                type="button"
                aria-label={t("landingPages.previous")}
                disabled={cataloguePage <= 1 || spotsLoading}
                onClick={() => changePage(cataloguePage - 1)}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-card text-ink transition-colors hover:bg-band disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ocean-action dark:hover:bg-band-dark"
              >
                <ChevronLeftIcon aria-hidden="true" />
              </button>
              {landingPageItems(cataloguePage, pageCount).map((item) => (
                typeof item === "number" ? (
                  <button
                    key={item}
                    type="button"
                    aria-label={t("landingPages.page", { page: item })}
                    aria-current={item === cataloguePage ? "page" : undefined}
                    disabled={spotsLoading}
                    onClick={() => changePage(item)}
                    className={`flex min-h-11 min-w-11 items-center justify-center rounded-card px-3 text-ui font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ocean-action ${item === cataloguePage
                      ? "bg-ocean-action text-white dark:bg-ocean-action-dark"
                      : "text-ink hover:bg-band dark:hover:bg-band-dark"} disabled:cursor-wait`}
                  >
                    {item}
                  </button>
                ) : (
                  <span key={item} aria-hidden="true" className="px-1 text-ui text-muted">…</span>
                )
              ))}
              <button
                type="button"
                aria-label={t("landingPages.next")}
                disabled={cataloguePage >= pageCount || spotsLoading}
                onClick={() => changePage(cataloguePage + 1)}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-card text-ink transition-colors hover:bg-band disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ocean-action dark:hover:bg-band-dark"
              >
                <ChevronRightIcon aria-hidden="true" />
              </button>
              <span className="sr-only" aria-live="polite">
                {t("landingPages.status", { current: cataloguePage, total: pageCount })}
              </span>
            </nav>
          )}
        </div>
      </section>

      {/* Mobile: floating map access, bottom-centre — mirrors the results page's
          "Karte" pill instead of a fixed icon in the topspots row header. Its
          semantic page colours follow the surrounding background in both
          themes; elevation keeps the control distinct from the content.
          It appears once the hero search has docked into the header: over
          the hero the search is the one entry, and the pill used to sit on
          the "Aktuelle Topspots" heading at the fold (review F5, 2026-12-05). */}
      {heroSearchDocked && (
        <MapPill to={spotMapHref()} state={{ from }} className="text-ink lg:hidden" />
      )}

      {/* Phones have no footer: room for the pill and the home indicator. */}
      <div aria-hidden="true" className="bg-page h-[calc(5rem+env(safe-area-inset-bottom,0px))] sm:hidden" />
      <Footer />
    </div>
  );
}
