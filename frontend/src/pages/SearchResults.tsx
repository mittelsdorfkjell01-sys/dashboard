import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import SpotTabs from "../components/SpotTabs";
import RegionWindView from "../components/search/RegionWindView";
import ResultsHeader from "../components/ResultsHeader";
import Footer from "../components/Footer";
import SpotCard from "../components/SpotCard";
import RegionTile from "../components/RegionTile";
import { ErrorBanner, EmptyState } from "../components/AsyncStates";
import MapPill from "../components/MapPill";
import { countryName } from "../lib/flags";
import { framingFor, REGION_FOCUS_ZOOM } from "../weather-map/camera";
import { spotMapHref } from "../weather-map/fieldUrlState";
import * as api from "../lib/api";
import { API_BASE, resolveMediaUrl } from "../lib/api";
import { useSpots, useSpotsLive, useTopSpots, useRegions } from "../lib/hooks";
import { searchDateRangeLabel } from "../lib/searchSubmit";
import { useSpotOriginsMixed } from "../context/SpotOriginContext";
import { useOptionalAuth } from "../context/AuthContext";
import { useSwr } from "../lib/swr";
import Chip from "../components/ui/Chip";
import type { Spot } from "../lib/types";
import { trackEvent } from "../lib/events";
import { useTranslation } from "react-i18next";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { t } from "i18next";
import { monthNames } from "../lib/i18n/locale";
import { getLenis, prefersReducedMotion } from "../lib/lenis";
import { discoverApiQuery, discoverFromParams, isDiscoverEmpty } from "../lib/discoverQuery";
import { weekRunLabel, whatSummary, whenSummary } from "../lib/discoverLabels";

// The one weather map, docked beside the results. Lazily imported: a result
// column read on a phone never pays for MapLibre.
const PublicMap = lazy(() => import("../public-map/PublicMap"));



// --- shared bits -----------------------------------------------------------

/** Breadcrumb + heading — shared by every axis so it can sit either above the
 *  content (loading/error/best-weeks) or inside the split-view grid (so its
 *  row lines up with the map). */
function ResultHead({ heading, crumb }: { heading: string; crumb?: string }) {
  // A place search (2026-12-19) carries no "Results for …" heading: the
  // place is the last crumb, "Übersicht › Suche › Balneario", and that crumb
  // is the page's h1 so the outline keeps one.
  if (crumb) {
    return (
      <nav aria-label={t("search.search")} className="flex flex-wrap items-baseline text-caption font-medium text-muted">
        {/* py/-my: a 44px tap target without moving the breadcrumb line. */}
        <Link to="/" className="-my-3.5 inline-block py-3.5 hover:underline">{t("search.overview")}</Link>
        <span className="mx-1.5 text-muted" aria-hidden="true">›</span>
        <span>{t("search.search")}</span>
        <span className="mx-1.5 text-muted" aria-hidden="true">›</span>
        <h1 className="min-w-0 break-words text-caption font-medium text-ink">{crumb}</h1>
      </nav>
    );
  }
  return (
    <>
      <nav className="text-caption font-medium text-muted">
        {/* py/-my: a 44px tap target without moving the breadcrumb line. */}
        <Link to="/" className="-my-3.5 inline-block py-3.5 hover:underline">{t("search.overview")}</Link>
        <span className="mx-1.5 text-muted">›</span>
        <span className="text-ink">{t("search.search")}</span>
      </nav>
      <h1 className="mt-2 text-heading font-semibold leading-tight text-balance text-ink">{heading}</h1>
    </>
  );
}

/** One tile row: a heading + a grid of spot cards. The column runs the full
 *  page now that the companion map is gone, so the grid widens with it
 *  (2 on phones, 3 from sm, 4 from lg) instead of stretching three cards. */
function SpotRow({
  title,
  spots,
  live,
  surface = "search",
}: {
  /** Left out when the breadcrumb already names the row ("Direkte Treffer"). */
  title?: string;
  spots: Spot[];
  live?: Map<string, api.LiveConditionsRead>;
  surface?: string;
}) {
  if (spots.length === 0) return null;
  return (
    <section className="pt-2" aria-label={title ? undefined : t("search.directHits")}>
      {title && <h2 className="mb-3 text-title font-semibold text-ink">{title}</h2>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-4">
        {spots.map((spot) => (
          <div key={spot.id}>
            <SpotCard spot={spot} live={live?.get(spot.id)} surface={surface} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** Placeholder in the exact grid of `SpotRow`, so the swap is a fill-in, not
 *  a reflow. */
function ResultsSkeleton() {
  return (
    <section className="pt-2" aria-busy="true" aria-label={t("common.loading")}>
      <div className="h-7 w-40 animate-pulse rounded-card bg-line motion-reduce:animate-none" />
      <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="animate-pulse motion-reduce:animate-none">
            <div className="aspect-video rounded-card bg-line" />
            <div className="mt-3 h-3 w-2/3 rounded-full bg-line" />
            <div className="mt-2 h-3 w-1/2 rounded-full bg-line" />
          </div>
        ))}
      </div>
    </section>
  );
}

/** One tile row of region tiles — the same grid as `SpotRow` (2026-12-06,
 *  before three wider region tiles beside four spot tiles). */
function RegionRow({
  title,
  regions,
}: {
  title?: string;
  regions: { slug: string; name: string; country?: string | null; image?: string | api.ImageRecord | null; spotCount?: number | null; sports?: string[] | null }[];
}) {
  if (regions.length === 0) return null;
  return (
    <section className="pt-2" aria-label={title ? undefined : t("search.directHits")}>
      {title && <h2 className="mb-3 text-title font-semibold text-ink">{title}</h2>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-4">
        {regions.map((r, i) => (
          <div key={r.slug || i}>
            <RegionTile slug={r.slug} name={r.name} country={r.country} image={r.image} spotCount={r.spotCount} sports={r.sports} />
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * The results layout: tiles in the reading column, the map docked beside it
 * from lg up. Since 2026-11-28 it is the site's one map (public-map/) in its
 * Spots tab only, with the Spot-Info look — framed on whatever the search
 * resolved to; before, the old wind-field map locked to wind. Below lg the
 * column runs full width and the same Spots map is one tap away through the
 * floating "Karte" pill.
 *
 * 2026-12-06: the heading runs across both columns, so the map's top edge is
 * flush with the first result row, and the map sticks exactly where it first
 * stands (measured, not a fixed `top-24`): it never moves while the results
 * scroll — before, it slid up the few pixels between its place and `top-24`.
 * Only once the results end does it leave with the page, so the footer stays
 * reachable. The map is the Spots map without mode switch, list, layers or
 * spot bar; a spot chosen on it appears as the first tile of the column.
 */
export const RESULTS_COLUMN = "mx-auto w-full max-w-[1180px] px-4 pt-2 pb-16 sm:px-8";

function ResultsLayout({
  children,
  head,
  frame,
  reserveMap = false,
  onMapSpot,
}: {
  children: React.ReactNode;
  /** Rendered atop the column, above the results. */
  head?: React.ReactNode;
  /** Camera for the companion map; null → no map (nothing resolved yet). */
  frame: { center: [number, number]; zoom: number } | null;
  /** While loading: hold the map column open so the results do not reflow
   *  into a narrower column once the map arrives. */
  reserveMap?: boolean;
  /** A spot chosen on the map, or null once cleared. */
  onMapSpot?: (spot: Spot | null) => void;
}) {
  // The docked map only exists from lg up; below it a CSS-hidden MapLibre map
  // would still load tiles and run its loop (main 2d9d172f).
  const desktopMap = useDesktopViewport("(min-width: 1024px)");
  const mapColumn = Boolean(frame) || reserveMap;
  const gridRef = useRef<HTMLDivElement>(null);
  // Where the columns start at scroll 0 — the map sticks right there.
  const [stickyTop, setStickyTop] = useState(96);
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || !mapColumn || !desktopMap) return;
    const measure = () => setStickyTop(Math.round(grid.getBoundingClientRect().top + window.scrollY));
    measure();
    // Anything above (a notice, the tabs, a longer heading) moves the start.
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [mapColumn, desktopMap]);
  const mapBox = {
    top: stickyTop,
    height: `max(420px, min(720px, calc(100vh - ${stickyTop}px - 1.5rem)))`,
  };
  return (
    <div className="mx-auto w-full max-w-[1570px] px-4 pt-2 pb-16 sm:px-8">
      {head}
      <div ref={gridRef} className={`mt-8${mapColumn ? " lg:grid lg:grid-cols-[1fr_minmax(360px,40%)] lg:items-start lg:gap-8" : ""}`}>
        <div className="min-w-0 space-y-10">{children}</div>

        {frame && desktopMap && (
          <div className="hidden self-stretch lg:block">
            {/* Held where it first stands while the result column scrolls. */}
            <div
              className="sticky overflow-hidden rounded-card border border-line"
              style={mapBox}
            >
              <Suspense fallback={<div className="h-full w-full animate-pulse bg-band" />}>
                <PublicMap embedded={{ ...frame, minimal: true }} onSpotSelect={onMapSpot} />
              </Suspense>
            </div>
          </div>
        )}
        {!frame && reserveMap && desktopMap && (
          <div className="hidden self-stretch lg:block" aria-hidden="true">
            <div className="sticky animate-pulse rounded-card bg-band motion-reduce:animate-none" style={mapBox} />
          </div>
        )}
      </div>

      {/* Below lg the map opens as the full page it is, already framed. */}
      {frame && (
        <MapPill
          to={spotMapHref(frame.center, frame.zoom)}
          className="text-ink lg:hidden"
        />
      )}
    </div>
  );
}

// --- similar-profile fetch (reuses /spots/{id}/similar?mode=charakter) ------

interface SimilarSpotApi {
  id: string;
  name: string;
  sports?: string[];
  region?: string | null;
  region_country?: string | null;
  image?: api.ImageRecord | null;
  origin?: api.SpotOrigin;
  wind?: number | null;
  wave_height?: number | null;
}

function similarToSpot(item: SimilarSpotApi): Spot {
  return {
    id: item.id,
    name: item.name,
    region: [item.region, countryName(item.region_country ?? undefined)].filter(Boolean).join(", "),
    regionName: item.region ?? undefined,
    regionCountry: item.region_country ?? null,
    origin: item.origin ?? "editorial",
    wind: item.wind ?? 0,
    typicalWindKt: item.wind ?? null,
    typicalWaveHeightM: item.wave_height ?? null,
    tags: [],
    image: resolveMediaUrl(item.image?.url) ?? "",
    hero: resolveMediaUrl(item.image?.url),
    heroFocal: item.image?.focal ?? null,
    heroFocalMobile: item.image?.focal_mobile ?? null,
    heroRotation: item.image?.rotation ?? 0,
    heroWidth: item.image?.width ?? null,
    sports: item.sports,
  };
}

/** Spots with a comparable profile to the anchor spot. */
function useSimilarSpots(spotId: string | undefined, sport?: string): Spot[] {
  const [spots, setSpots] = useState<Spot[]>([]);
  useEffect(() => {
    if (!spotId) {
      setSpots([]);
      return;
    }
    const ctrl = new AbortController();
    const query = new URLSearchParams({ mode: "charakter", limit: "6" });
    if (sport) query.set("sport", sport);
    fetch(`${API_BASE}/spots/${encodeURIComponent(spotId)}/similar?${query}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("similar unavailable"))))
      .then((body: { results?: SimilarSpotApi[] }) => setSpots((body.results ?? []).map(similarToSpot)))
      .catch((e: unknown) => {
        if (!(e instanceof DOMException && e.name === "AbortError")) setSpots([]);
      });
    return () => ctrl.abort();
  }, [spotId, sport]);
  return spots;
}

/** A hit the loaded catalogue page does not hold, as a minimal tile. */
function hitToSpot(hit: api.SearchSpot): Spot {
  return {
    id: hit.id,
    uuid: hit.id,
    slug: hit.slug,
    name: hit.name,
    region: "",
    origin: hit.origin ?? "editorial",
    wind: 0,
    tags: [],
    image: "",
    coords: hit.location ? [hit.location.lat, hit.location.lon] : undefined,
    sports: hit.sports,
  };
}

/** Resolve light search hits to full catalogue Spots (image/region/meta).
 *  The catalogue is only its first page (100 spots by name), so a hit outside
 *  it falls back to a minimal tile instead of vanishing — and the server's
 *  order (direct hit first) is kept. */
function enrichSpots(hits: api.SearchSpot[], catalogue: Spot[]): Spot[] {
  const bySlug = new Map<string, Spot>();
  const byId = new Map<string, Spot>();
  for (const s of catalogue) {
    if (s.slug) bySlug.set(s.slug, s);
    byId.set(s.id, s);
    if (s.uuid) byId.set(s.uuid, s);
  }
  return hits.map((h) => bySlug.get(h.slug) ?? byId.get(h.id) ?? hitToSpot(h));
}

// --- page ------------------------------------------------------------------

/**
 * Search results in an Airbnb-style split: tiles on the left, a companion map
 * on the right. Three tile rows top-to-bottom — direct hits, spots with a
 * comparable profile, and what's performing right now — plus the region
 * rankings for the open-axis queries. Everything renders in the landing's own
 * grammar (SpotCard / RegionTile) so a result reads as the same product.
 *
 * Routing by open axes (place × time):
 *  • place present (spot/region/free text) → GET /search → direct hits + similar + performing.
 *  • place open + a month → GET /search/best-regions → region ranking + performing.
 *  • place open + time open ("nur Suchen") → discovery: performing + a map around the visitor.
 *  • ?mode=weeks + an entity → GET /areas/best-weeks → the temporal "best weeks" list.
 */
export default function SearchResults() {
  const [params] = useSearchParams();
  // „Entdecken“ (no place) has its own answer; every other search keeps the
  // place-first results below.
  return params.get("mode") === "entdecken" ? <DiscoverResults /> : <PlaceResults />;
}

/**
 * „Entdecken“: spots for a time of year and a kind of riding, ranked by the
 * server (`/search/discover`). With months and a stay length each card says
 * when its best run of that many weeks falls.
 */
function DiscoverResults() {
  const [params] = useSearchParams();
  const eventKey = params.toString();
  const value = useMemo(() => discoverFromParams(new URLSearchParams(eventKey)), [eventKey]);
  const query = useMemo(() => discoverApiQuery(value), [value]);
  useEffect(() => {
    trackEvent("search", { surface: "search", context: { mode: "entdecken", query: eventKey.slice(0, 120) } });
  }, [eventKey]);

  const found = useSwr(`discover:${JSON.stringify(query)}`, () => api.getDiscover(query), {
    revalidateOnMount: "stale",
  });
  const { data: catalogue } = useSpots({ limit: 100 });
  const hits = found.data?.spots;
  const spots = useMemo(() => (hits ? enrichSpots(hits, catalogue ?? []) : []), [hits, catalogue]);
  const runs = useMemo(
    () => new Map((hits ?? []).flatMap((h) => (h.best_weeks ? [[h.slug, h.best_weeks] as const] : []))),
    [hits],
  );
  const { data: liveData } = useSpotsLive(spots.map((s) => s.id));
  const frame = useMemo(
    () => framingFor(spots.flatMap((spot) => (spot.coords ? [spot.coords] : []))),
    [spots],
  );

  const summary = [whenSummary(value), whatSummary(value)].filter(Boolean).join(" · ");
  const heading = isDiscoverEmpty(value) || !summary ? t("search.panel.resultsAll") : summary;
  const timeChosen = Boolean(value.months.length || value.from);
  const loading = found.loading && !found.data;

  return (
    <div className="flex min-h-screen flex-col bg-page">
      <ResultsHeader />
      <main className="flex-1 pt-24">
        {loading && (
          <ResultsLayout frame={null} reserveMap head={<ResultHead heading={heading} />}>
            <ResultsSkeleton />
          </ResultsLayout>
        )}
        {!loading && found.error && !found.data && (
          <div className="mx-auto w-full max-w-page px-4 pt-2 sm:px-8">
            <ResultHead heading={heading} />
            <div className="mt-8">
              <ErrorBanner title={t("search.unavailable")} message={found.error} onRetry={found.reload} />
            </div>
          </div>
        )}
        {!loading && found.data && (
          <ResultsLayout frame={frame} head={<ResultHead heading={heading} />}>
            <p className="max-w-measure text-ui text-muted">
              {timeChosen ? t("search.panel.resultsLede") : t("search.panel.resultsLedeYear")}
            </p>
            {spots.length === 0 ? (
              <EmptyState message={t("search.panel.noResults")} />
            ) : (
              <section className="pt-2">
                <h2 className="text-title font-semibold text-ink">{t("search.panel.resultsTitle")}</h2>
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-4">
                  {spots.map((spot) => {
                    const run = spot.slug ? runs.get(spot.slug) : undefined;
                    return (
                      <div key={spot.id}>
                        <SpotCard spot={spot} live={liveData?.get(spot.id)} surface="discover" />
                        {run && (
                          <p className="mt-1 text-caption text-ink-soft">
                            {t("search.panel.bestRun", { range: weekRunLabel(run) })}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </ResultsLayout>
        )}
      </main>
      <Footer />
    </div>
  );
}

function PlaceResults() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const q = (params.get("q") ?? "").trim();
  const sport = params.get("sport") ?? undefined;
  const week = params.get("week");
  const weeks = params.get("weeks") ?? undefined;
  const month = params.get("month");
  const dateRangeLabel = searchDateRangeLabel(params.get("from"), params.get("to"));
  const spotId = params.get("spot_id") ?? undefined;
  const regionId = params.get("region_id") ?? undefined;
  const mode = params.get("mode"); // "weeks" → the temporal best-weeks list
  // Results view (chosen 2026-11-24): the tiles as before, or the hits grouped
  // by region with their wind months. Kept in the URL so it can be shared.
  const view = params.get("view") === "regionen" ? "regionen" : "uebersicht";
  const originParam = params.get("origin");

  const eventKey = params.toString();
  useEffect(() => {
    const eventParams = new URLSearchParams(eventKey);
    trackEvent("search", {
      surface: "search",
      context: {
        query: (eventParams.get("q") ?? "").trim().slice(0, 120),
        sport: eventParams.get("sport"),
        mode: eventParams.get("mode"),
      },
    });
  }, [eventKey]); // one event per navigated search URL

  const placeOpen = !q && !spotId && !regionId;
  const timeOpen = !week && !weeks && !month;
  const placeEntity = spotId ?? regionId;

  const showWeeks = mode === "weeks" && Boolean(placeEntity);
  const discovery = placeOpen && timeOpen && !showWeeks;
  const showBestRegions = placeOpen && !timeOpen && !showWeeks; // a month, place open
  const showSearch = !placeOpen && !showWeeks; // a place is present

  // Herkunftsfacette: nur wirksam, solange der Katalog überhaupt gemischt ist
  // (sonst filtert sie entweder alles oder nichts), und nur für die Listen, bei
  // denen die Herkunft am Treffer selbst mitkommt.
  const originsMixed = useSpotOriginsMixed();
  const originFilter =
    originsMixed && (originParam === "editorial" || originParam === "community")
      ? (originParam as api.SpotOrigin)
      : null;
  const byOrigin = useCallback(
    (spots: Spot[]) =>
      originFilter ? spots.filter((spot) => (spot.origin ?? "editorial") === originFilter) : spots,
    [originFilter],
  );
  const setOriginFilter = (next: api.SpotOrigin | null) => {
    const nextParams = new URLSearchParams(params);
    if (next) nextParams.set("origin", next);
    else nextParams.delete("origin");
    setParams(nextParams, { replace: true });
  };

  // Shared data.
  const { data: catalogue, loading: catalogueLoading, error: catalogueError, reload: reloadCatalogue } = useSpots({ limit: 100 });
  const { data: topSpots, error: topSpotsError, reload: reloadTopSpots } = useTopSpots(6);
  const performing = useMemo(() => byOrigin((topSpots ?? []).slice(0, 6)), [topSpots, byOrigin]);
  // Region catalogue (SWR-cached under the "regions" key — every consumer on
  // this page, including DiscoveryRegions below, shares the one fetch) so
  // direct-hit region tiles can carry image/country/spot_count/sports
  // without an extra request per tile.
  const { data: regionsCatalogue, error: regionsError, reload: reloadRegions } = useRegions();
  const regionById = useMemo(
    () => new Map((regionsCatalogue ?? []).map((r) => [r.id, r])),
    [regionsCatalogue],
  );

  const auth = useOptionalAuth();
  const audience = auth?.user ? `account:${auth.user.id}` : "anonymous";
  const monthNumber = month ? Number(month) : undefined;
  const query = { q, sport, week: week ? Number(week) : undefined, weeks, month: monthNumber };
  const weeksQuery = { spot_id: spotId, region_id: regionId, sport };
  const regionsQuery = { sport, month: monthNumber, weeks };
  const options = { revalidateOnMount: "stale" } as const;
  const direct = useSwr(!discovery && !showWeeks && !showBestRegions && auth?.ready !== false
    ? `search:${audience}:${JSON.stringify(query)}` : null, () => api.getSearch(query), options);
  const seasonalWeeks = useSwr(!discovery && showWeeks
    ? `search:weeks:${JSON.stringify(weeksQuery)}` : null, () => api.getBestWeeks(weeksQuery), options);
  const seasonalRegions = useSwr(!discovery && !showWeeks && showBestRegions
    ? `search:regions:${JSON.stringify(regionsQuery)}` : null, () => api.getBestRegions(regionsQuery), options);
  const activeSearch = showWeeks ? seasonalWeeks : showBestRegions ? seasonalRegions : direct;
  const result = direct.data;
  const bestWeeks = seasonalWeeks.data;
  const bestRegions = seasonalRegions.data;
  const regionMeta = regionById;
  const loading = activeSearch.loading || (!discovery && !showWeeks && !showBestRegions && auth?.ready === false);
  const error = activeSearch.data ? null : activeSearch.error;

  const monthName = month ? monthNames()[Number(month) - 1] : null;
  const geocodeName = result?.geocode?.name;
  const nearby = result?.resolved === "point" || result?.resolved === "area";

  const heading = showWeeks
    ? t("search.bestWeeksFor", { q })
    : discovery
    ? t("search.discover")
    : showBestRegions
    ? dateRangeLabel
      ? t("search.bestRegionsRange", { range: dateRangeLabel })
      : monthName ? t("search.bestRegionsMonth", { month: monthName }) : t("search.bestRegions")
    : nearby && geocodeName
    ? result?.resolved === "area" ? t("search.spotsIn", { name: geocodeName }) : t("search.spotsNear", { name: geocodeName })
    : q ? t("search.resultsFor", { q }) : t("search.search");
  // The breadcrumb's last step replaces the "Results for" h1: on the tile
  // view it is "Direkte Treffer" (the row below loses that heading — the
  // spot itself already names the place), on the region view the place.
  const crumb = showSearch
    ? view === "uebersicht" ? t("search.directHits") : q || undefined
    : undefined;
  const pageLoading = loading || (discovery && catalogueLoading && !catalogue);
  const criticalError = error ?? (discovery && !catalogue ? catalogueError : null);
  const partialError = criticalError ? null : catalogueError ?? topSpotsError ?? regionsError;
  const retryAll = () => {
    activeSearch.reload();
    reloadCatalogue();
    reloadTopSpots();
    reloadRegions();
  };

  // Direct-hit spots (enriched) + the anchor for the "comparable profile" row.
  const directSpots = useMemo(
    () => byOrigin(result ? enrichSpots(result.spots, catalogue ?? []) : []),
    [result, catalogue, byOrigin],
  );
  const anchorSpotId = spotId ?? directSpots[0]?.uuid ?? directSpots[0]?.id;
  const similarAll = useSimilarSpots(showSearch ? anchorSpotId : undefined, sport);
  const similar = useMemo(() => byOrigin(similarAll), [similarAll, byOrigin]);

  // Live conditions for everything shown on tiles/map.
  const liveIds = useMemo(
    () => Array.from(new Set([...directSpots, ...similar, ...performing].map((s) => s.id))),
    [directSpots, similar, performing],
  );
  const { data: liveData } = useSpotsLive(liveIds);
  const live = liveData ?? undefined;

  // Both views list the same spots: direct hits first, then the comparable ones.
  const viewSpots = useMemo(() => {
    const seen = new Set<string>();
    return [...directSpots, ...similar].filter((spot) => (seen.has(spot.id) ? false : (seen.add(spot.id), true)));
  }, [directSpots, similar]);
  const viewTabs = useMemo(() => {
    const left = new URLSearchParams(params);
    left.delete("view");
    const right = new URLSearchParams(params);
    right.set("view", "regionen");
    return [
      { id: "uebersicht", label: t("search.overview"), href: `/search?${left.toString()}` },
      { id: "regionen", label: t("search.byRegion"), href: `/search?${right.toString()}` },
    ];
  }, [params, t]);
  // The month the wind strips outline: the searched one, else the month of
  // the searched dates or weeks, else the current month.
  const focusMonth = useMemo(() => {
    if (month && Number(month) >= 1 && Number(month) <= 12) return Number(month);
    const from = params.get("from");
    if (from && /^\d{4}-\d{2}/.test(from)) return Number(from.slice(5, 7));
    const firstWeek = Number((weeks ?? week ?? "").split("-")[0]);
    if (firstWeek >= 1 && firstWeek <= 53) return Math.min(12, Math.floor(((firstWeek - 1) * 12) / 52) + 1);
    return new Date().getMonth() + 1;
  }, [month, params, weeks, week]);

  const directRegions = useMemo(
    () =>
      (result?.regionen ?? []).map((r) => {
        const meta = regionById.get(r.id);
        return {
          slug: r.slug,
          name: r.name,
          country: meta?.country ?? null,
          image: meta?.image,
          spotCount: meta?.spot_count ?? null,
          sports: meta?.sports ?? null,
        };
      }),
    [result, regionById],
  );

  // What the companion map should be looking at, in the order the search
  // itself resolved: a named region is an area, so it gets the region frame;
  // otherwise the hits (or, on the discovery view, what's performing) are
  // framed by their own bounding box. Nothing resolved → no map.
  const mapFrame = useMemo(() => {
    const regionCenter = (result?.regionen ?? [])
      .map((r) => regionById.get(r.id)?.center)
      .find((center): center is NonNullable<typeof center> => Boolean(center));
    if (regionCenter) return { center: [regionCenter.lon, regionCenter.lat] as [number, number], zoom: REGION_FOCUS_ZOOM };
    const framed = directSpots.length ? directSpots : similar.length ? similar : performing;
    return framingFor(framed.flatMap((spot) => (spot.coords ? [spot.coords] : [])));
  }, [result, regionById, directSpots, similar, performing]);

  // A spot chosen on the docked map (2026-12-06, in place of the map's spot
  // bar): it leads the column as its own first tile and leaves the rows below
  // so it is not shown twice. Cleared by a new search or a tap beside it.
  const [mapSpot, setMapSpot] = useState<Spot | null>(null);
  useEffect(() => { setMapSpot(null); }, [eventKey]);
  const onMapSpot = useCallback((spot: Spot | null) => {
    setMapSpot(spot);
    if (!spot || window.scrollY < 1) return;
    // Back to the top, where the column starts level with the map.
    const lenis = getLenis();
    if (lenis) lenis.scrollTo(0, { immediate: prefersReducedMotion() });
    else window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, []);
  const withoutPick = useCallback(
    (spots: Spot[]) => (mapSpot ? spots.filter((spot) => spot.id !== mapSpot.id) : spots),
    [mapSpot],
  );

  return (
    <div className="flex min-h-screen flex-col bg-page">
      <ResultsHeader />

      <main className="flex-1 pt-24">
        {/* The loading state takes the results' own shape — same column,
            same map column, same card grid, and room for the view tabs a
            place search gets — so the arriving results do not shove the
            heading, the cards and the footer around (CLS, F12). */}
        {pageLoading && (
          <>
            {showSearch && <div aria-hidden="true" className="h-16" />}
            <ResultsLayout frame={null} reserveMap={showSearch} head={<ResultHead heading={heading} crumb={crumb} />}>
              <ResultsSkeleton />
            </ResultsLayout>
          </>
        )}

        {criticalError && !pageLoading && (
          <div className="mx-auto w-full max-w-page px-4 pt-2 sm:px-8">
            <ResultHead heading={heading} crumb={crumb} />
            <div className="mt-8">
              <ErrorBanner title={t("search.unavailable")} message={criticalError} onRetry={retryAll} />
            </div>
          </div>
        )}

        {!pageLoading && !criticalError && showWeeks && bestWeeks && (
          <div className={RESULTS_COLUMN}>
            <ResultHead heading={heading} crumb={crumb} />
            <div className="mt-8">
              <BestWeeksList data={bestWeeks} place={q} />
            </div>
          </div>
        )}

        {!pageLoading && !criticalError && showSearch && viewSpots.length > 0 && (
          <SpotTabs tabs={viewTabs} activeId={view} label={t("search.resultView")} className="pb-4" />
        )}

        {!pageLoading && !criticalError && showSearch && view === "regionen" && viewSpots.length > 0 && (
          <div className={RESULTS_COLUMN}>
            <ResultHead heading={heading} crumb={crumb} />
            <RegionWindView spots={viewSpots} month={focusMonth} />
          </div>
        )}

        {!pageLoading && !criticalError && (discovery || showBestRegions || showSearch) && !(showSearch && view === "regionen" && viewSpots.length > 0) && (
          <ResultsLayout frame={mapFrame} head={<ResultHead heading={heading} crumb={crumb} />} onMapSpot={onMapSpot}>
            {mapSpot && (
              <SpotRow title={t("search.pickedOnMap")} spots={[mapSpot]} live={live} />
            )}
            {originsMixed && (
              <OriginFacet active={originFilter} onChange={setOriginFilter} />
            )}
            {partialError && (
              <ErrorBanner
                title={t("search.partialFailed")}
                message={partialError}
                onRetry={retryAll}
              />
            )}
            {showSearch && (
              <>
                <RegionRow regions={directRegions} />
                <SpotRow
                  title={directRegions.length ? t("search.spots") : undefined}
                  spots={withoutPick(directSpots)}
                  live={live}
                />
                {directSpots.length === 0 && directRegions.length === 0 && (
                  <EmptyState message={t("search.noDirectHits")} />
                )}
                <SpotRow title={t("search.moreSpots")} spots={withoutPick(similar)} live={live} />
              </>
            )}

            {showBestRegions && (
              <BestRegionsRow data={bestRegions} meta={regionMeta} />
            )}

            <SpotRow title={t("recommendations.currentTitle")} spots={withoutPick(performing)} live={live} surface="now" />

            {discovery && <DiscoveryRegions />}
          </ResultsLayout>
        )}
      </main>

      <Footer />
    </div>
  );
}

/**
 * Herkunftsfacette. Die Unterscheidung ist Autorschaft, nicht Qualität —
 * deshalb steht sie hier als Auswahl und nicht als Rangfolge, und die Legende
 * sagt beides ausdrücklich. Erscheint nur, wenn der Katalog gemischt ist.
 */
function OriginFacet({
  active,
  onChange,
}: {
  active: api.SpotOrigin | null;
  onChange: (next: api.SpotOrigin | null) => void;
}) {
  const options: { value: api.SpotOrigin | null; label: string }[] = [
    { value: null, label: t("search.allSpots") },
    { value: "editorial", label: t("search.fromEditorial") },
    { value: "community", label: t("search.fromCommunity") },
  ];
  return (
    <div>
      <div role="group" aria-label={t("search.originGroup")} className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Chip
            key={option.label}
            active={active === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Chip>
        ))}
      </div>
      <p className="mt-2 text-caption text-muted">
        {t("search.originNote")}
      </p>
    </div>
  );
}

// --- open-axis pieces ------------------------------------------------------

function BestRegionsRow({
  data,
  meta,
}: {
  data: api.BestRegionsResponse | null;
  meta: Map<string, api.Region>;
}) {
  const ranking = data?.regions ?? [];
  if (ranking.length === 0) {
    return <EmptyState message={t("search.noSeasonData")} />;
  }
  return (
    <RegionRow
      title={t("search.directHits")}
      regions={ranking.map((r) => {
        const m = r.id ? meta.get(r.id) : undefined;
        return {
          slug: r.slug ?? m?.slug ?? "",
          name: r.name ?? m?.name ?? r.slug ?? "",
          country: m?.country ?? null,
          image: m?.image,
          spotCount: m?.spot_count ?? null,
          sports: m?.sports ?? null,
        };
      })}
    />
  );
}

/** Server-ordered regions for the discovery view. */
function DiscoveryRegions() {
  const [data, setData] = useState<api.BestRegionsResponse | null>(null);
  const [meta, setMeta] = useState<Map<string, api.Region>>(new Map());
  const { data: regions } = useRegions();

  useEffect(() => {
    let alive = true;
    api.getBestRegions({}).then((r) => alive && setData(r)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (regions) setMeta(new Map(regions.map((x) => [x.id, x])));
  }, [regions]);

  const ranking = (data?.regions ?? []).slice(0, 4);
  if (ranking.length === 0) return null;
  return (
    <RegionRow
      title={t("search.topRegions")}
      regions={ranking.map((r) => {
        const m = r.id ? meta.get(r.id) : undefined;
        return {
          slug: r.slug ?? m?.slug ?? "",
          name: r.name ?? m?.name ?? r.slug ?? "",
          country: m?.country ?? null,
          image: m?.image,
          spotCount: m?.spot_count ?? null,
          sports: m?.sports ?? null,
        };
      })}
    />
  );
}

/** The server-ordered "best weeks" answer, reached via ?mode=weeks. */
function BestWeeksList({ data, place }: { data: api.BestWeeksResponse; place: string }) {
  const weeks = (data.weeks ?? []).slice(0, 12);
  if (weeks.length === 0) {
    return <EmptyState message={t("search.noSeasonDataPlace")} />;
  }
  const best = weeks[0]?.week;
  return (
    <section>
      <p className="mb-4 max-w-measure text-body text-muted">{t("search.bestWeeksLede", { place: place || t("search.thisPlace") })}</p>
      <ul className="space-y-2">
        {weeks.map((w) => {
          const isBest = w.week === best;
          return (
            <li key={w.week} className="flex items-center gap-3 rounded-card border border-line bg-surface px-4 py-3">
              <span className={`h-2 w-2 rounded-full ${isBest ? "bg-orange" : "bg-teal"}`} />
              <span className="font-medium text-ink">{t("search.calendarWeek", { week: w.week })}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
