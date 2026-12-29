import { useLocation } from "react-router-dom";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import LandingHeader from "../components/LandingHeader";
import LandingHero from "../components/LandingHero";
import MobileSearchTrigger from "../components/MobileSearchTrigger";
import RecommendationRow, { SWIPE_ROW_TITLE } from "../components/RecommendationRow";
import SpotCard from "../components/SpotCard";
import Footer from "../components/Footer";
import { ErrorBanner } from "../components/AsyncStates";
import LandingFilters, { landingSelection, type LandingFilterGroup } from "../components/LandingFilters";
import LandingSortControl, { type LandingSort } from "../components/LandingSort";
import { useLandingSpotPage, useLandingSpots } from "../lib/hooks";
import LazySearchPanel, { preloadSearchPanel } from "../components/search/LazySearchPanel";
import { prefetchPublicMap } from "../lib/mapPrefetch";
import LandingMapPill from "../components/LandingMapPill";
import { getLenis } from "../lib/lenis";
import { spotMapHref } from "../weather-map/fieldUrlState";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { useAuth } from "../context/AuthContext";
import { useHistoryEntryState } from "../lib/historyEntry";
import { useSetLandingSpotOriginsMixed } from "../context/SpotOriginContext";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "../lib/icons";

type SortMode = LandingSort;

// The recommendation surfaces serve every sport plus the cross-sport aggregate;
// "all" (no sport filter) ranks each spot by the single sport it is best for.
const AGGREGATE_SPORT = "all";
// "Topspots" and "Nächste Woche" list every qualifying
// spot up to three full rows of the five-column grid, strongest first.
const LANDING_ROW_TILES = 15;
const ROW_ORDER = ["now", "next_week", "season"] as const;
type LandingRow = (typeof ROW_ORDER)[number];

/** ISO week (1-53) for a date, used to build the climatology "next weeks" window. */
function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

const SearchBar = lazy(() => import("../components/SearchBar"));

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
  // Einordnung + Stil joined the panel on 2026-12-24.
  const [filterClassification, setFilterClassification] = useHistoryEntryState<string>("landing.classification", "");
  const [filterStyle, setFilterStyle] = useHistoryEntryState<string>("landing.style", "");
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
  // Which recommendation rows still have (or may still get) spots. The first
  // of them lends its title to the heading beside the filter icon and drops
  // its own, so the first tile row always starts at the same height, the one
  // the desktop hero leaves room for (2026-12-24). A row that settles empty
  // hands that place on to the next one.
  const [rowVisible, setRowVisible] = useState<Record<LandingRow, boolean>>({
    now: true,
    next_week: true,
    season: true,
  });
  const rowVisibility = useMemo(
    () =>
      Object.fromEntries(
        ROW_ORDER.map((row) => [
          row,
          (visible: boolean) =>
            setRowVisible((current) => (current[row] === visible ? current : { ...current, [row]: visible })),
        ]),
      ) as Record<LandingRow, (visible: boolean) => void>,
    [],
  );
  const firstRow = ROW_ORDER.find((row) => rowVisible[row]) ?? null;
  const desktopSearch = useDesktopViewport();
  // One or two words per title, the same on phones and desktop (2026-12-28).
  const rowTitles: Record<LandingRow, string> = {
    now: t("recommendations.currentTitle"),
    next_week: t("recommendations.nextWeekTitle"),
    season: t("recommendations.seasonTitle"),
  };
  // Remember where the map is opened from, so its close button can return here.
  const from = location.pathname + location.search;
  const [cataloguePage, setCataloguePage] = useHistoryEntryState("landing.page", 1);
  // From page 2 on the landing is the spot list alone (2026-12-27): no hero,
  // no recommendation rows, the header docked from the start, as if the page
  // were already scrolled past the hero. Scrolling up stops at the list.
  const listOnly = cataloguePage > 1;
  const rowsShown = showRows && !listOnly;
  // With no recommendation row on screen (A–Z, page 2+, or every row settled
  // empty) "Alle Spots" takes the heading beside the filter itself, so the
  // grid starts right under the controls (2026-12-28).
  const gridLeads = !rowsShown || !firstRow;
  const spotListHeadingRef = useRef<HTMLHeadingElement | null>(null);
  // Mobile search sheet (Airbnb-style full-screen flow); desktop keeps the
  // inline SearchBar dropdown. The sheet is a full-screen overlay that locks
  // body scroll while open, so we deliberately do NOT scroll to the top when
  // opening: the visitor stays exactly where they were and, on close, keeps
  // scrolling from that same point.
  const [searchOpen, setSearchOpen] = useState(false);
  // Once the hero search reaches the header line it hands over to the header:
  // it has morphed into the lupe (mobile) / compact pill (desktop) on the way
  // (lib/searchMorph) instead of scrolling up over the fixed bar. The header
  // reports its single dock point (`onDockedChange`), where the hand-off is.
  const [heroSearchDocked, setHeroSearchDocked] = useState(false);
  const [mobileSearchLoaded, setMobileSearchLoaded] = useState(false);
  const mobileSearchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const openSearch = (trigger: HTMLButtonElement) => {
    mobileSearchTriggerRef.current = trigger;
    setMobileSearchLoaded(true);
    setSearchOpen(true);
  };

  // Warm the search-sheet chunk on idle so the first tap — from the hero pill or
  // the docked header lupe — opens instantly, with no lazy-chunk stall before
  // the slide-up begins.
  useEffect(() => {
    const preload = () => void preloadSearchPanel().catch(() => undefined);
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

  // Warm /map behind the Karte pill once the landing has settled (2026-12-24,
  // "die Karte soll so fertig geladen sein wie ganz rausgezoomt"): its code
  // and worker, at low priority and never on Save-Data or 2G
  // (lib/mapPrefetch.ts). Since 2026-12-28 /map opens on Satellit, whose
  // imagery is never fetched ahead. The pill warms it at once on intent.
  const warmMap = () => void prefetchPublicMap();
  useEffect(() => {
    const idle = window as typeof window & {
      requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId = 0;
    const timer = window.setTimeout(() => {
      if (idle.requestIdleCallback) idleId = idle.requestIdleCallback(warmMap, { timeout: 4000 });
      else warmMap();
    }, 2500);
    return () => {
      window.clearTimeout(timer);
      if (idleId) idle.cancelIdleCallback?.(idleId);
    };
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
  const filterValues = useMemo(
    () => ({ sport: filterSport, level: filterLevel, classification: filterClassification, style: filterStyle }),
    [filterSport, filterLevel, filterClassification, filterStyle],
  );
  const anyFilterActive = Object.values(filterValues).some(Boolean);
  const handleFilterChange = useCallback(
    (group: LandingFilterGroup, value: string) => {
      const setters = {
        sport: setFilterSport,
        level: setFilterLevel,
        classification: setFilterClassification,
        style: setFilterStyle,
      } as const;
      setters[group](value);
      setCataloguePage(1);
    },
    [setFilterSport, setFilterLevel, setFilterClassification, setFilterStyle, setCataloguePage],
  );
  const filteredCatalogue = anyFilterActive || sortMode === "az";
  const landingPageQuery = filteredCatalogue
    ? {
        page: cataloguePage,
        version: landing.data?.version,
        sort: sortMode,
        ...landingSelection(filterValues),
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
    // Into or out of the list-only pages the hero comes or goes: the page
    // jumps to the top instead of gliding over a layout that just changed.
    const jump = page > 1 !== listOnly || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setCataloguePage(page);
    requestAnimationFrame(() => {
      if (!jump) {
        spotListHeadingRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
        return;
      }
      // Page 2 on starts with the list; page 1 is the landing again, from its
      // top (the rows above the list load late and would push a list
      // position away).
      const lenis = getLenis();
      if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
      else window.scrollTo(0, 0);
    });
  };

  return (
    // `landing-ink` rebinds the ink tokens to the brand petrol for this page
    // only (see index.css) — the start page's dark type is the switch blue,
    // every other page keeps the warm near-black.
    <div className="landing-ink relative">
      <LandingHeader sticky showMenu heroless={listOnly} onMobileSearch={openSearch} onDockedChange={setHeroSearchDocked} />

      <h1 className="sr-only">
        {t("search.landingH1")}
      </h1>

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
      {!listOnly && (
      <section className="landing-hero relative flex flex-col overflow-hidden">
        <LandingHero spots={landing.data?.spots ?? []} />

        {/* Search — vertically centred in the photo below the header row
            (desktop restored 2026-12-20; phones too since 2026-12-24, so the
            first tile row fits under the photo). The 64px keeps the taller bar
            clear of the header's receding zone (LandingHeader: sentinel above
            180px) on short windows. On mobile it is the search entry and docks
            into the header once scrolled (see LandingHeader). */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 pt-16 sm:px-6">
          <div id="landing-search" className="pointer-events-auto relative z-modal w-full max-w-content">
            <span data-landing-header-sentinel aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px" />
            {/* Mobile pill; the panel hides it while it is up. At
                the header line it disappears at once and the header lupe fades
                in (no fold on phones since 2026-12-06 — desktop only). */}
            <div
              data-landing-search-fold
              className={`sm:hidden ${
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
                <Suspense fallback={<div aria-hidden className="hero-glass h-14 w-full rounded-search" />}>
                  <SearchBar />
                </Suspense>
              )}
            </div>
          </div>
        </div>
      </section>
      )}

      {mobileSearchLoaded && (
        <LazySearchPanel
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          returnFocusRef={mobileSearchTriggerRef}
        />
      )}

      {/* 2 — Extended white section: aktuelle Top Spots (moved here onto the
          white background) + all spots as Airbnb-style cards. The rounded sheet
          rises over the hero for a seamless transition. */}
      <section className={`relative z-10 bg-page ${listOnly ? "pt-16 sm:pt-20" : "-mt-5 rounded-t-card"}`}>
        <div className="mx-auto w-full max-w-page px-4 pt-6 sm:px-8">
          {/* Header row: the first-row heading (recommended mode) on the left
              and order + filter on the right, on the same line. In A–Z mode the
              ranked rows are hidden, so only those two remain. The order rolls
              out beside the icon (2026-12-24); the icon opens the layered panel
              (right edge on desktop, a sheet on phones) with sport, level,
              Einordnung and Stil plus live counts (+ a personalization toggle
              when signed in). Sport applies to the rows and the "Alle Spots"
              grid; the other groups narrow the grid. */}
          <div data-landing-controls className="relative mb-3 flex min-h-11 items-center justify-between gap-3 sm:mb-4 sm:gap-4">
            {gridLeads ? (
              <h2 ref={spotListHeadingRef} className={`${SWIPE_ROW_TITLE} scroll-mt-24`}>
                {t("recommendations.allSpots")}
              </h2>
            ) : (
              <h2 className={SWIPE_ROW_TITLE}>
                {rowTitles[firstRow!]}
              </h2>
            )}
            <div className="flex shrink-0 items-center gap-1">
              {/* Phones: the order is the first row of the filter panel. */}
              {desktopSearch && (
                <LandingSortControl
                  value={sortMode}
                  onChange={(value) => {
                    setSortMode(value);
                    setCataloguePage(1);
                  }}
                />
              )}
              <LandingFilters
                values={filterValues}
                onChange={handleFilterChange}
                resultCount={filterResultCount}
                showPersonalization={Boolean(user)}
                ignorePersonalization={ignorePersonalization}
                onIgnorePersonalization={setIgnorePersonalization}
                sort={desktopSearch ? undefined : {
                  value: sortMode,
                  onChange: (value) => {
                    setSortMode(value);
                    setCataloguePage(1);
                  },
                }}
                onReset={() => {
                  setFilterSport("");
                  setFilterLevel("");
                  setFilterClassification("");
                  setFilterStyle("");
                  setCataloguePage(1);
                }}
              />
            </div>
            {/* The "Karte" pill centred over the first spot row; it drops to
                the bottom edge on the first scroll ("Tropfen"). Phones show it
                as the bare round disc there, the filter keeps the right edge
                (2026-12-27; until then the disc sat right of the filter). */}
            <span className="pointer-events-none absolute inset-x-0 top-0 mx-auto flex h-full w-max items-center [&>*]:pointer-events-auto">
              <LandingMapPill to={spotMapHref()} state={{ from }} onIntent={warmMap} discAtRest={!desktopSearch} />
            </span>
          </div>

          {rowsShown && (
            <>
              <RecommendationRow
                title={rowTitles.now}
                surface="now"
                sport={rowSport}
                personalized={personalized}
                hideHeader
                defer
                shortTitleOnPhone
                maxTiles={LANDING_ROW_TILES}
                onVisibilityChange={rowVisibility.now}
              />
              <RecommendationRow
                title={rowTitles.next_week}
                surface="next_week"
                sport={rowSport}
                personalized={personalized}
                hideHeader={firstRow === "next_week"}
                className={firstRow === "next_week" ? "" : "mt-10 sm:mt-12"}
                defer
                shortTitleOnPhone
                maxTiles={LANDING_ROW_TILES}
                onVisibilityChange={rowVisibility.next_week}
              />
              <RecommendationRow
                title={rowTitles.season}
                surface="season"
                sport={rowSport}
                personalized={personalized}
                weeks={nextWeeks}
                hideHeader={firstRow === "season"}
                className={firstRow === "season" ? "" : "mt-10 sm:mt-12"}
                defer
                shortTitleOnPhone
                onVisibilityChange={rowVisibility.season}
              />
            </>
          )}
        </div>

        <div className={`mx-auto max-w-page px-4 pb-16 sm:px-8 ${gridLeads ? "" : "pt-12"}`}>
          {!gridLeads && (
            <h2
              ref={spotListHeadingRef}
              className="scroll-mt-24 text-lead font-semibold text-ink"
            >
              {t("recommendations.allSpots")}
            </h2>
          )}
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
            <div className={`${gridLeads ? "" : "mt-6 "}grid auto-rows-fr grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-10 lg:grid-cols-5`}>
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
              className="mb-6 mt-10 flex flex-wrap items-center justify-center gap-2 lg:mb-0"
              aria-label={t("landingPages.label")}
            >
              <button
                type="button"
                aria-label={t("landingPages.previous")}
                disabled={cataloguePage <= 1 || spotsLoading}
                onClick={() => changePage(cataloguePage - 1)}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-card text-ink transition-colors hover:bg-band disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal"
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
                    className={`flex min-h-11 min-w-11 items-center justify-center rounded-card px-3 text-ui font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal ${item === cataloguePage
                      ? "bg-teal text-white"
                      : "text-ink hover:bg-band"} disabled:cursor-wait`}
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
                className="flex min-h-11 min-w-11 items-center justify-center rounded-card text-ink transition-colors hover:bg-band disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal"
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

      {/* The "Karte" pill lives in the first row's heading line above and
          drops to its floating place, bottom-centre, on scroll (LandingMapPill)
          — on phones and desktop alike; it is the one way into the map. */}

      <Footer />
    </div>
  );
}
