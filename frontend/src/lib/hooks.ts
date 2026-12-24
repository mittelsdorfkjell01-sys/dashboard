// Data-loading hooks: fetch from the API, adapt to frontend shapes, and expose
// { data, loading, error, reload } so every page can render a skeleton / error
// state instead of a blank screen. Backed by a shared stale-while-revalidate
// cache (see ./swr): navigating between pages renders cached data instantly and
// refreshes in the background instead of re-showing a skeleton and re-fetching.

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOptionalAuth } from "../context/AuthContext";
import type { Spot } from "./types";
import * as api from "./api";
import { adaptSpot, adaptSpots } from "./adapt";
import { peek, revalidate, usePersistentSwr, useSwr, type SwrState } from "./swr";
import {
  landingCatalogSeed,
  rememberLandingCatalogSeed,
  resolvedLandingCatalogSeed,
  type LandingCatalogSeed,
} from "./landingCatalogSeed";
import type { NormalizedForecastSeries } from "./forecastNormalization";
export {
  useCommunityFeed,
  usePersistedState,
  useRatingScore,
  type CommunityFeedState,
} from "./communityHooks";

// Kept as names for backward-compatible imports; identical shape to SwrState.
export type AsyncState<T> = SwrState<T>;
export type AsyncStateReloadable<T> = SwrState<T>;

export interface LandingSpotsData {
  spots: Spot[];
  total: number;
  version: string;
  page_size: number;
  origins_mixed: boolean;
}

const LANDING_FALLBACK_MS = 60 * 60_000;

/** Bounded first-paint catalogue plus every curated landing hero. */
export function useLandingSpots(): AsyncStateReloadable<LandingSpotsData> {
  const key = "spots:landing";
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && !navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("offline", update);
    window.addEventListener("online", update);
    return () => {
      window.removeEventListener("offline", update);
      window.removeEventListener("online", update);
    };
  }, []);
  const state = usePersistentSwr(key, () => {
    return api.getLandingSpots();
  }, {
    storageKey: "swd.landing-spots.v2",
    maxAgeMs: LANDING_FALLBACK_MS,
  }, {
    maxAgeMs: 5 * 60_000,
    refreshIntervalMs: 5 * 60_000,
    refreshOnReconnect: true,
  });
  const savedAt = peek(key)?.ts;
  const expired = useDeadlinePassed(savedAt === undefined ? NaN : savedAt + LANDING_FALLBACK_MS);
  const live = state.data && !expired ? state.data : null;
  // The build's catalogue file covers a cold API: shown only until the live
  // catalogue arrives (or instead of it when the API fails, marked stale).
  const seed = useLandingCatalogSeed(!live);
  const shown = live ?? (seed as api.LandingSpotsResponse | null);
  const data = useMemo(
    () => shown ? { ...shown, spots: adaptSpots(shown.spots, new Map()) } : null,
    [shown],
  );
  return {
    ...state,
    data,
    loading: data ? false : state.loading || (expired && state.refreshing),
    stale: Boolean(data && (offline || state.stale || state.error)),
  };
}

/** The landing catalogue file the bootstrap started, once it has arrived. */
function useLandingCatalogSeed(wanted: boolean): LandingCatalogSeed | null {
  const [seed, setSeed] = useState<LandingCatalogSeed | null>(
    () => resolvedLandingCatalogSeed() ?? null,
  );
  useEffect(() => {
    if (!wanted || seed) return;
    const pending = landingCatalogSeed();
    if (!pending) return;
    let active = true;
    void pending.then((body) => {
      rememberLandingCatalogSeed(body);
      if (active && body) setSeed(body);
    });
    return () => {
      active = false;
    };
  }, [wanted, seed]);
  return wanted ? seed : null;
}

/** Load one additional landing catalogue page only when the visitor opens it. */
export function useLandingSpotPage(
  query: api.LandingSpotPageQuery | null,
): AsyncStateReloadable<LandingSpotsData> {
  const key = query ? `spots:landing-page:${JSON.stringify(query)}` : null;
  const state = useSwr(
    key,
    () => api.getLandingSpotPage(query!),
    {
      maxAgeMs: 5 * 60_000,
      revalidateOnMount: "stale",
      refreshOnReconnect: true,
    },
  );
  const data = useMemo(
    () => state.data
      ? { ...state.data, spots: adaptSpots(state.data.spots, new Map()) }
      : null,
    [state.data],
  );
  return { ...state, data };
}

/** Facet counts for the landing filter panel. `selection` null → nothing is
 *  fetched (the panel is closed). Each selection is cached on its own, so
 *  stepping back to an earlier choice shows its counts at once. */
export function useLandingFacets(
  selection: api.LandingFilterSelection | null,
): AsyncStateReloadable<api.LandingFacets> {
  const key = selection ? `spots:landing-facets:${JSON.stringify(selection)}` : null;
  return useSwr(key, () => api.getLandingFacets(selection!), {
    maxAgeMs: 5 * 60_000,
    revalidateOnMount: "stale",
  });
}

/** Spots (+ their regions), adapted. Regions come from the shared cache, so a
 *  spot list never re-fetches the region catalogue from scratch. */
export function useSpots(
  query: api.SpotQuery = {},
  enabled = true,
): AsyncStateReloadable<Spot[]> {
  const key = `spots:${JSON.stringify(query)}`;
  const persist = query.limit === 100 && Object.keys(query).length === 1;
  const spots = usePersistentSwr(
    enabled ? key : null,
    () => api.getSpots(query),
    persist ? {
        storageKey: "swd.public-spots.v1",
        maxAgeMs: 7 * 24 * 60 * 60 * 1000,
      } : null,
    // A catalogue fetched minutes ago is reused when a second view mounts
    // (2026-12-02: the landing page's embedded map and its "Alle Spots" grid
    // share one request instead of fetching 500 spots twice).
    { revalidateOnMount: "stale" },
  );
  const data = useMemo(
    () => (spots.data ? adaptSpots(spots.data, new Map()) : null),
    [spots.data],
  );
  return {
    data,
    loading: spots.loading,
    refreshing: spots.refreshing,
    stale: spots.stale,
    error: spots.error,
    errorStatus: spots.errorStatus,
    reload: spots.reload,
  };
}

/** "aktuelle Top Spots" — published spots ranked by this week's wind forecast,
 *  today's conditions and popularity (backend `/spots/top`), adapted with their
 *  regions. Rotates daily; same shape as {@link useSpots} so tiles are unchanged. */
export function useTopSpots(limit = 5): AsyncStateReloadable<Spot[]> {
  const spots = useSwr(
    `top-spots:kitesurf:${limit}`,
    () => api.getTopSpots(limit, "kitesurf"),
  );
  const data = useMemo(
    () => (spots.data ? adaptSpots(spots.data, new Map()) : null),
    [spots.data],
  );
  return {
    data,
    loading: spots.loading,
    refreshing: spots.refreshing,
    stale: spots.stale,
    error: spots.error,
    errorStatus: spots.errorStatus,
    reload: spots.reload,
  };
}

/** Personalized ordering with the same public SpotSummary card contract. */
export function useRecommendations(
  query: api.RecommendationQuery,
  enabled = true,
): AsyncStateReloadable<Spot[]> {
  const auth = useOptionalAuth();
  const isPublic = query.personalized === false;
  const audience = isPublic ? "public" : auth?.user ? `account:${auth.user.id}` : "anonymous";
  const key = `recommendations:${audience}:${JSON.stringify(query)}`;
  // Only the explicitly non-personalized variant is public. Keeping these
  // three small landing lists across reloads makes returning visits render
  // immediately, while account-specific rankings never reach localStorage.
  const persistent = isPublic
    ? {
        storageKey: `swd.public-recommendations.v1:recommendations:${JSON.stringify(query)}`,
        maxAgeMs: 6 * 60 * 60 * 1000,
      }
    : null;
  const state = usePersistentSwr(
    enabled && (isPublic || auth?.ready !== false) ? key : null,
    () => api.getRecommendations(query),
    persistent,
  );
  const data = useMemo(
    () => (state.data ? adaptSpots(state.data, new Map()) : null),
    [state.data],
  );
  return { ...state, data };
}

/** A single spot (full record) + its region, adapted. */
export function useSpot(id?: string): AsyncStateReloadable<Spot> {
  const spot = useSwr(id ? `spot:${id}` : null, () => api.getSpot(id!), {
    maxAgeMs: 60_000,
    revalidateOnMount: "stale",
  });
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage === "en" ? "en" : "de";
  const data = useMemo(
    () => (spot.data ? adaptSpot(spot.data, undefined, locale) : null),
    [spot.data, locale],
  );
  return {
    data,
    loading: spot.loading,
    refreshing: spot.refreshing,
    stale: spot.stale,
    error: spot.error,
    errorStatus: spot.errorStatus,
    reload: spot.reload,
  };
}

export function useWindClimatology(
  id?: string,
  window?: { fromYear: number; toYear: number } | null,
): AsyncStateReloadable<api.WindClimatologyRead> {
  // Debounce the two bounds as primitives (an inline object would reset the
  // timer every render); a window re-aggregates server-side from stored data.
  const fromYear = useDebouncedValue(window?.fromYear, 300);
  const toYear = useDebouncedValue(window?.toYear, 300);
  const windowed = fromYear != null && toYear != null;
  return useSwr(
    id ? `wind-climatology-v2:${id}:${windowed ? `${fromYear}-${toYear}` : "full"}` : null,
    () => api.getWindClimatology(id!, windowed ? { fromYear, toYear } : {}),
  );
}

/** Debounces a fast-changing value (e.g. a slider being dragged). The
 *  returned value only catches up `delayMs` after the input stops changing.
 *  Compared by identity: pass a primitive or a memoised object, never an
 *  inline literal, or the timer re-arms on every render and never settles. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export interface WindClimatologyV3Selection {
  minWindKn: number;
  maxWindKn: number | null; // null = open upper bound ("40+")
  directionMode: api.WindDirectionMode;
}

export interface WindClimatologyV3State {
  /** Payload for the most recently *resolved* selection — kept on screen
   *  while a newer selection is still loading, so the chart never blanks
   *  out mid-interaction. */
  data: api.WindClimatologyV3Read | null;
  /** True once the very first variant for this spot has ever loaded. */
  ready: boolean;
  /** A newer selection is in flight; `data` still reflects the previous one. */
  switching: boolean;
  error: string | null;
  notFound: boolean;
}

const V3_DEBOUNCE_MS = 300;

/** Whether this build may ask the public V3 endpoints at all. They answer 404
 *  for every spot while the server's WIND_CLIMATOLOGY_V3_PUBLIC_ENABLED is off
 *  (the default), so asking anyway cost each spot visit failed requests and
 *  console errors before the V2 fallback (F10, 2026-12-05). Mirrors that switch:
 *  turn both on together. With a server allowlist, spots outside it still get
 *  their 404 and fall back to V2 as before. */
export const WIND_CLIMATOLOGY_V3_PUBLIC = import.meta.env.VITE_WIND_CLIMATOLOGY_V3_PUBLIC === "true";

/** Phase 5 public V3 weekly-reliability data. Debounces the selection (slider
 *  drags don't fire a request per pixel), caches per spot+variant via the
 *  shared SWR store, and keeps the previous variant's data visible while a
 *  new one loads instead of blanking the chart. `enabled=false` short-circuits
 *  to an idle state without ever calling the API (feature-flag/V2-fallback gate). */
export function useWindClimatologyV3(
  spotId: string | undefined,
  selection: WindClimatologyV3Selection,
  enabled: boolean,
  window?: { fromYear: number; toYear: number } | null,
): WindClimatologyV3State {
  // Debounce one object that only changes when a bound changes. Callers pass
  // inline literals (useSpotBestSeason), and a fresh object every render kept
  // the debounce firing forever: every 300 ms it set state, re-rendered the
  // whole spot page and armed the next timer, so the page never went idle
  // and scrolling stuttered (2026-12-22).
  const { minWindKn, maxWindKn, directionMode } = selection;
  const stableSelection = useMemo(
    () => ({ minWindKn, maxWindKn, directionMode }),
    [minWindKn, maxWindKn, directionMode],
  );
  const committed = useDebouncedValue(stableSelection, V3_DEBOUNCE_MS);
  const fromYear = useDebouncedValue(window?.fromYear, V3_DEBOUNCE_MS);
  const toYear = useDebouncedValue(window?.toYear, V3_DEBOUNCE_MS);
  const windowed = fromYear != null && toYear != null;
  const key =
    enabled && spotId
      ? `wind-climatology-v3:${spotId}:${committed.minWindKn}:${committed.maxWindKn ?? "plus"}:${committed.directionMode}:${windowed ? `${fromYear}-${toYear}` : "full"}`
      : null;
  const swr = useSwr(key, () =>
    api.getWindClimatologyV3(spotId!, {
      minWindKn: committed.minWindKn,
      maxWindKn: committed.maxWindKn,
      directionMode: committed.directionMode,
      ...(windowed ? { fromYear, toYear } : {}),
    }),
  );

  const [display, setDisplay] = useState<api.WindClimatologyV3Read | null>(null);
  const [everLoaded, setEverLoaded] = useState(false);
  useEffect(() => {
    if (swr.data) {
      setDisplay(swr.data);
      setEverLoaded(true);
    }
  }, [swr.data]);
  useEffect(() => {
    if (!enabled) {
      setDisplay(null);
      setEverLoaded(false);
    }
  }, [enabled, spotId]);

  return {
    data: display,
    ready: everLoaded,
    switching: !!key && swr.loading && display !== null,
    error: everLoaded ? null : swr.error,
    notFound: !everLoaded && !!swr.error && /404|not available|not found/i.test(swr.error),
  };
}

/** The spot's natural "best travel season" window (V3 `best_season`), fetched
 *  with the default wind window and auto-upgraded to the spot's reviewed usable
 *  directions when available — the same default the detailed Windmonate module
 *  shows. Deliberately independent of the module's URL/slider selection so the
 *  summary lines (Daten header, Info tab) stay a stable at-a-glance answer.
 *  Best-effort: returns null while loading, on error, or when no clear season
 *  exists, so callers simply render nothing. Shares the V3 SWR cache key, so on
 *  the Daten tab it usually costs no extra request. */
export function useSpotBestSeason(spotId?: string): { start_date: string; end_date: string } | null {
  const [directionMode, setDirectionMode] = useState<api.WindDirectionMode>("all");
  // No V3 → no season line; the request would only come back 404.
  const enabled = Boolean(spotId) && WIND_CLIMATOLOGY_V3_PUBLIC;
  const v3 = useWindClimatologyV3(spotId, { minWindKn: 15, maxWindKn: 20, directionMode }, enabled);
  useEffect(() => {
    // `direction` is optional-chained too: the guard above only covers a
    // missing payload, and a payload without that block crashed the whole spot
    // page — a best-season teaser is not worth taking the page down for.
    if (v3.data?.direction?.usable_available && directionMode === "all") setDirectionMode("usable");
  }, [v3.data, directionMode]);
  const season = v3.data?.best_season;
  return season ? { start_date: season.start_date, end_date: season.end_date } : null;
}

/** Live conditions for a spot (best-effort; failure is non-fatal). */
export function useSpotLive(id?: string): AsyncStateReloadable<api.LiveConditionsRead> {
  const enabled = import.meta.env.VITE_WEATHER_POLLING_ENABLED === "true";
  return useSwr(id ? `live:${id}` : null, () => api.getSpotLive(id!), enabled ? {
      refreshIntervalMs: 5 * 60_000, jitterRatio: 0.15,
      refreshOnFocus: true, refreshOnReconnect: true, maxAgeMs: 10 * 60_000,
    } : {});
}

/** Tiles for exactly these spots → Map by id. Spots that are not (or no
 *  longer) public are missing from it. */
export function useSpotCards(ids: string[]): AsyncStateReloadable<Map<string, Spot>> {
  const sortedIds = [...new Set(ids)].sort();
  const key = sortedIds.length ? `spot-cards:${sortedIds.join(",")}` : null;
  const state = useSwr(key, async () => {
    const chunks: string[][] = [];
    for (let i = 0; i < sortedIds.length; i += 100) chunks.push(sortedIds.slice(i, i + 100));
    return (await Promise.all(chunks.map((chunk) => api.getSpots({ ids: chunk.join(","), limit: 100 })))).flat();
  });
  const data = useMemo(
    () => (state.data ? new Map(adaptSpots(state.data, new Map()).map((spot) => [spot.id, spot])) : null),
    [state.data],
  );
  return { ...state, data };
}

/** Batch live conditions for several spots → Map by spot_id. One request per
 *  ≤20 ids (the endpoint's cap) instead of one per tile — chunked and merged
 *  here so callers never have to think about the limit. Best-effort. */
export function useSpotsLive(
  ids: string[],
  enabled = true,
): AsyncStateReloadable<Map<string, api.LiveConditionsRead>> {
  // Sort for a stable cache key regardless of input order.
  const sortedIds = [...new Set(ids)].sort();
  const key = enabled && sortedIds.length ? `live-batch:${sortedIds.join(",")}` : null;
  const state = useSwr(key, async () => {
    const chunks: string[][] = [];
    for (let i = 0; i < sortedIds.length; i += 20) chunks.push(sortedIds.slice(i, i + 20));
    const results = await Promise.all(chunks.map((chunk) => api.getSpotsLive(chunk)));
    return results.flat();
  });
  const data = useMemo(
    () => (state.data ? new Map(state.data.map((d) => [d.spot_id, d])) : null),
    [state.data]
  );
  return { data, loading: state.loading, refreshing: state.refreshing, stale: state.stale, error: state.error, errorStatus: state.errorStatus, reload: state.reload };
}

/** Normalized 10-day forecast with hourly detail across the full horizon. */
export function useSpotForecast(id?: string): AsyncStateReloadable<NormalizedForecastSeries> {
  const enabled = import.meta.env.VITE_WEATHER_POLLING_ENABLED === "true";
  const state = useSwr(id ? `forecast:${id}` : null, () => api.getSpotForecast(id!, 10), enabled ? {
    refreshIntervalMs: 45 * 60_000, jitterRatio: 0.15,
    refreshOnFocus: true, refreshOnReconnect: true, maxAgeMs: 60 * 60_000,
  } : {});
  const expired = useDeadlinePassed(state.data?.valid_until ? Date.parse(state.data.valid_until) : NaN);
  const data = useMemo(() => expired && state.data
    ? {
        ...state.data,
        stale: true,
        availability: state.data.availability && {
          atmosphere: staleAvailability(state.data.availability.atmosphere),
          solar: staleAvailability(state.data.availability.solar),
          marine: staleAvailability(state.data.availability.marine),
        },
      }
    : state.data, [expired, state.data]);
  return { ...state, data };
}

const staleAvailability = (status: api.AvailabilityStatus | null) =>
  status === "available" ? "available_stale" : status;

function useDeadlinePassed(deadline: number): boolean {
  const [, rerender] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = window.setTimeout(
      () => rerender((value) => value + 1),
      Math.max(0, deadline - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [deadline]);
  return Number.isFinite(deadline) && Date.now() >= deadline;
}

/**
 * Warm the Daten tab's forecast while the visitor reads the Info tab
 * (2026-11-25, "Daten-Tab vorladen"), so switching tabs shows the data at
 * once. Joins an in-flight request and skips a cached one.
 */
export function prefetchSpotForecast(id: string): void {
  const key = `forecast:${id}`;
  const cached = peek(key);
  if (cached?.data !== undefined || cached?.inflight) return;
  void revalidate(key, () => api.getSpotForecast(id, 10));
}

/** Forecast hour nearest to now for lightweight hints on the Info tab. */
export function useSpotForecastSummary(id?: string): AsyncStateReloadable<api.ForecastSummaryRead> {
  const enabled = import.meta.env.VITE_WEATHER_POLLING_ENABLED === "true";
  const state = useSwr(id ? `forecast-summary:${id}` : null, () => api.getSpotForecastSummary(id!), {
    revalidateOnMount: "stale",
    maxAgeMs: 60 * 60_000,
    ...(enabled ? {
      refreshIntervalMs: 45 * 60_000, jitterRatio: 0.15,
      refreshOnFocus: true, refreshOnReconnect: true,
    } : {}),
  });
  const expired = useDeadlinePassed(state.data?.valid_until ? Date.parse(state.data.valid_until) : NaN);
  return { ...state, data: expired && state.data ? { ...state.data, hour: null } : state.data };
}

/** Region season aggregate (52 weeks). Best-effort. */
export function useRegionSeason(id?: string): AsyncStateReloadable<api.RegionSeasonResponse> {
  return useSwr(id ? `region-season:${id}` : null, () => api.getRegionSeason(id!));
}

/** Open time: the best weeks for a region. Best-effort. */
export function useBestWeeks(regionId?: string): AsyncStateReloadable<api.BestWeeksResponse> {
  return useSwr(
    regionId ? `best-weeks:${regionId}` : null,
    () => api.getBestWeeks({ region_id: regionId! })
  );
}

/** All regions (raw backend records), cached once and shared app-wide. */
export function useRegions(enabled = true): AsyncStateReloadable<api.Region[]> {
  return useSwr(enabled ? "regions" : null, () => api.getRegions());
}

/** Admin region list — includes drafts. */
export function useAdminRegions(): AsyncStateReloadable<api.Region[]> {
  return useSwr("admin-regions", () => api.getAdminRegionsFlat());
}

/** Resolve one region by slug regardless of status (so draft preview works). */
export function useRegionBySlug(slug: string | undefined) {
  return useSwr(slug ? `region-slug:${slug}` : null, () =>
    api.getRegionBySlug(slug!)
  );
}
