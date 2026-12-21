import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ErrorInfo, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import i18next from "i18next";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import LandingHeader from "../components/LandingHeader";
import { PinnedPageBack } from "../components/ScrollBackButton";
import SpotTabs from "../components/SpotTabs";
import DatenPage from "../components/data/daten/DatenPage";
import MapPill from "../components/MapPill";
import { spotMapHref } from "../weather-map/fieldUrlState";
import { SPOT_FOCUS_ZOOM } from "../weather-map/camera";
import SpotTitle from "../components/SpotTitle";
import SpotGalleryTile from "../components/SpotGalleryTile";
import PhotoGalleryOverlay from "../components/PhotoGalleryOverlay";
import SpotCommentBox from "../components/SpotCommentBox";
import Footer from "../components/Footer";
import SimilarSpots from "../components/SimilarSpots";
import { SpotOriginLine } from "../components/SpotOriginMark";
import { SpotFacilities, SpotFacts } from "../components/SpotProfileCard";
import SpotStatus from "../components/SpotStatus";
import SpotWindMonthsTile from "../components/SpotWindMonthsTile";
import SpotRoseTile from "../components/rose/SpotRoseTile";
import SpotActions from "../components/SpotActions";
import SpotDescription from "../components/SpotDescription";
import SpotConditionHints from "../components/SpotConditionHints";
import SpotEditorialClassification from "../components/SpotEditorialClassification";
import { EditorialHero, SectionBand } from "../components/editorial";
import { ErrorBanner } from "../components/AsyncStates";
import { CheckCircleIcon } from "../lib/icons";
import { sportLabel } from "../lib/labels";
import { sortFeed } from "../lib/communityFeed";
import { useSpot, useSpotLive, useSpotForecast, useSpotForecastSummary, useSpotBestSeason, prefetchSpotForecast } from "../lib/hooks";
import { useCommunityFeed } from "../lib/communityHooks";
import { facilitiesFromMap } from "../lib/spotView";
import { mapLinkProps } from "../lib/mapLinks";
import { spotPath } from "../lib/spotRoutes";
import type { SpotSummary } from "../lib/api";
import { adaptSpot } from "../lib/adapt";
import { findSpotPreview } from "../lib/spotPreview";
import { prefetchSpotMaps } from "../lib/mapPrefetch";
import { spotForecastDayHours } from "../lib/spotForecastWindow";

const SPOT_INFO_GRID = "lg:grid-cols-[minmax(320px,1fr)_minmax(420px,560px)_minmax(320px,1fr)]";
const LocatorMap = lazy(() => import("../components/LocatorMap"));

/** React Router's position in this tab's history (0 = first in-app entry). */
function historyIndex(): number | null {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === "number" ? idx : null;
}

export default function SpotDetail() {
  const { spotName } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const activeTab = location.pathname.endsWith("/daten") ? "daten" : "info";
  // Back-glyph bookkeeping (see goBack): the history position this spot was
  // entered at. React Router keeps an `idx` in history.state: a push (a tab
  // switch) raises it, a replace (canonical slug, the Windmonate selection in
  // the query) keeps it — router state would not survive those replaces.
  // Re-read when another spot is opened from this one.
  const entryIndex = useMemo(() => (spotName ? historyIndex() : null), [spotName]);
  const reduceMotion = useReducedMotion();

  // Info ↔ Daten (chosen 2026-11-24, "Untergrund blendet mit"): the light
  // and the dark ground cross-fade over 300ms behind the content (see the
  // wrapper below), the old content fades out in 100ms and the new one fades
  // in over 200ms after it. Until then the content slid 12px and the ground
  // jumped from light to dark in one frame — the jump was all anyone saw.
  const HOUSE = [0.22, 1, 0.36, 1] as const;
  const tabContentVariants = {
    enter: reduceMotion ? { opacity: 1 } : { opacity: 0 },
    center: reduceMotion
      ? { opacity: 1 }
      : { opacity: 1, transition: { duration: 0.2, delay: 0.1, ease: HOUSE } },
    exit: reduceMotion ? { opacity: 1 } : { opacity: 0, transition: { duration: 0.1, ease: HOUSE } },
  };

  const { data: spot, loading, error, errorStatus, reload } = useSpot(spotName);
  // While the full record loads (several seconds on a cold API), show what the
  // clicked tile already knew: photo, name, region, sports.
  const previewLocale = i18n.resolvedLanguage === "en" ? "en" : "de";
  const [directPreview, setDirectPreview] = useState<SpotSummary>();
  const cachedPreview = useMemo(() => loading ? findSpotPreview(spotName, previewLocale) : null,
    [loading, spotName, previewLocale]);
  const preview = cachedPreview ?? (loading && directPreview && spotName &&
    (directPreview.id === spotName || directPreview.slug === spotName)
      ? adaptSpot(directPreview, undefined, previewLocale) : null);
  useEffect(() => {
    if (!loading || cachedPreview || !spotName || !/^[a-z0-9_-]+$/i.test(spotName)) return;
    const controller = new AbortController();
    fetch(`/spot-preview/${encodeURIComponent(spotName)}.json`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) return;
        const row = await res.json();
        if (!controller.signal.aborted && typeof row?.name === "string" &&
            (row.id === spotName || row.slug === spotName)) setDirectPreview(row);
      })
      .catch(() => undefined); // The normal spot request also handles missing previews.
    return () => controller.abort();
  }, [loading, cachedPreview, spotName]);
  const spotId = spot?.uuid;
  const {
    data: live,
    loading: liveLoading,
    error: liveError,
    stale: liveStale,
    reload: reloadLive,
  } = useSpotLive(activeTab === "daten" ? spotId : undefined);
  const { data: forecastSummary } = useSpotForecastSummary(activeTab === "info" ? spotId ?? preview?.uuid : undefined);
  // The Info tab reads the full forecast only once it has been warmed in the
  // idle time below: the rose then shows whether the wind turns.
  const [forecastWarm, setForecastWarm] = useState(false);
  const { data: forecast, loading: forecastLoading, error: forecastError } =
    useSpotForecast(activeTab === "daten" || forecastWarm ? spotId : undefined);
  const { posts, photos, loading: commentsLoading, error: commentsError, reload: reloadFeed, addTip, removeTip, replaceTip } =
    useCommunityFeed(activeTab === "info" ? spotId : undefined);
  // On the Info tab, fetch the Daten tab's forecast once the page is idle, so
  // the switch to "Daten" needs no wait.
  useEffect(() => {
    if (activeTab !== "info" || !spotId) return;
    const run = () => {
      prefetchSpotForecast(spotId);
      setForecastWarm(true);
    };
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(run, { timeout: 3000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(run, 1500);
    return () => clearTimeout(timer);
  }, [activeTab, spotId]);
  // Best travel season — surfaced on both tabs (a line in the Info identity
  // column, a jump link in the Daten header). Best-effort; null hides it.
  const bestSeason = useSpotBestSeason(spot?.id);
  useEffect(() => {
    if (!spot) return;
    const canonical = spotPath(spot, activeTab);
    if (location.pathname !== canonical) {
      const preserveScroll = typeof location.state?.preserveScroll === "number";
      navigate(canonical, {
        replace: true,
        state: location.state,
        preventScrollReset: preserveScroll,
      });
    }
  }, [activeTab, location.pathname, location.state, navigate, spot]);

  // The rose's hours: the hour now from the summary, then the later hours of
  // the full forecast once it is there (for a turning wind).
  const roseHours = useMemo(() => {
    const now = forecastSummary?.hour;
    if (!now) return [];
    const start = Date.parse(now.time);
    const later = (forecast?.days ?? [])
      .flatMap((day) => day.hours)
      .filter((hour) => Date.parse(hour.time) > start);
    return [now, ...later];
  }, [forecastSummary, forecast]);

  // Today's hours for the rose tile's second page ("Richtung über den Tag"):
  // the spot's local today, else the first day that carries hours.
  const todayHours = useMemo(() => {
    const days = forecast?.days ?? [];
    if (!days.length) return [];
    let today: string | null = null;
    try {
      today = new Intl.DateTimeFormat("en-CA", { timeZone: forecast?.timezone || "UTC" }).format(new Date());
    } catch {
      today = null;
    }
    const withHours = days.filter((day) => spotForecastDayHours(day).length >= 2);
    const day = withHours.find((d) => (d.local_date ?? d.date) === today) ?? withHours[0];
    return day ? spotForecastDayHours(day) : [];
  }, [forecast]);

  const [galleryOpen, setGalleryOpen] = useState(false);
  const galleryTriggerRef = useRef<HTMLButtonElement>(null);
  const galleryFrameRef = useRef<HTMLDivElement>(null);
  const [galleryHeight, setGalleryHeight] = useState<number>();
  const [galleryRightInset, setGalleryRightInset] = useState(0);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const mapSlotRef = useRef<HTMLDivElement>(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    if (descriptionExpanded) return;
    const frame = galleryFrameRef.current;
    if (!frame) return;
    const measure = () => {
      const tile = frame.firstElementChild as HTMLElement | null;
      setGalleryHeight(tile?.offsetHeight ?? frame.offsetHeight);
      setGalleryRightInset(Math.max(0, frame.offsetWidth - (tile?.offsetWidth ?? frame.offsetWidth)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [activeTab, descriptionExpanded, loading, photos.length]);

  useEffect(() => {
    if (activeTab !== "info" || loading || mapReady) return;
    const slot = mapSlotRef.current;
    if (!slot) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setMapReady(true);
        observer.disconnect();
      },
      { rootMargin: "500px 0px" },
    );
    observer.observe(slot);
    return () => observer.disconnect();
  }, [activeTab, loading, mapReady]);

  // Warm the two maps this page leads to (Lage, /map from Daten) once the
  // page is idle, so opening them shows the ground at once (2026-12-03).
  const spotLng = spot?.coords?.[1];
  const spotLat = spot?.coords?.[0];
  useEffect(() => {
    if (loading || spotLng === undefined || spotLat === undefined) return;
    const start = () => { void prefetchSpotMaps(spotLng, spotLat); };
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(start, { timeout: 4000 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(start, 1500);
    return () => window.clearTimeout(timer);
  }, [loading, spotLng, spotLat]);

  // The back glyph returns to where the visitor came from — search results
  // with their query and filters, the map, a region — and skips the Info/Daten
  // tab switches made on this page. Until 2026-12-05 it always went to "/",
  // which dropped the result list mid-comparison. A direct visit (shared
  // link, new tab) has no in-app origin and still lands on the start page.
  // Only history steps are used, never a URL taken from router state.
  const goBack = () => {
    const current = historyIndex();
    if (entryIndex == null || current == null || entryIndex <= 0) {
      navigate("/");
      return;
    }
    navigate(-(Math.max(current - entryIndex, 0) + 1));
  };

  if (loading && preview) {
    return (
      <div className="spot-detail-page relative min-h-screen min-w-0 max-w-full overflow-x-clip bg-page" aria-busy="true">
        <LandingHeader
          width="body"
          mobileSpotControls
          left={
            <PinnedPageBack onBack={goBack} photoSelector=".spot-detail-page main > :first-child" />
          }
        />
        <main className="min-w-0 max-w-full">
          <EditorialHero
            image={preview.hero}
            focal={preview.heroFocal}
            focalMobile={preview.heroFocalMobile}
            rotation={preview.heroRotation}
            imageWidth={preview.heroWidth}
            alt={preview.name}
            credit={preview.heroCredit}
            delivery={preview.heroDelivery}
            frameClassName="h-[clamp(220px,62vw,260px)] sm:aspect-[21/9] sm:h-auto"
          />
          <div className="relative" style={{ backgroundColor: "var(--sw-page)" }}>
            <SpotTabs
              tabs={[
                { id: "info", label: t("spot.tabs.info"), href: spotPath(preview, "info") },
                { id: "daten", label: t("spot.tabs.data"), href: spotPath(preview, "daten") },
              ]}
            />
            <SectionBand tone="page" pad="md" width="spotBody">
              <div className={`grid min-w-0 gap-x-8 gap-y-10 lg:gap-y-12 ${SPOT_INFO_GRID}`}>
                <div className="min-w-0">
                  <SpotEditorialClassification spot={preview} className="mb-2" />
                  <SpotTitle spot={preview} />
                  {forecastSummary?.spot_id === preview.uuid && forecastSummary?.hour && (
                    <SpotConditionHints spot={preview} forecast={forecastSummary} className="mt-4" />
                  )}
                  {preview.sports && preview.sports.length > 0 && (
                    <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2">
                      {preview.sports.map((s) => (
                        <span key={s} className="inline-flex items-center gap-1 text-ui font-medium text-ink">
                          {sportLabel(s)}
                          <CheckCircleIcon checkOnly width={16} height={16} className="text-ink" />
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-10 h-4 w-full animate-pulse rounded-card bg-line" />
                  <div className="mt-3 h-4 w-5/6 animate-pulse rounded-card bg-line" />
                  <div className="mt-3 h-4 w-2/3 animate-pulse rounded-card bg-line" />
                </div>
              </div>
            </SectionBand>
          </div>
        </main>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="relative min-h-screen bg-page">
        <LandingHeader />
        <div className="hero-h w-full animate-pulse bg-ink-soft" />
        <div className="mx-auto max-w-page px-4 pt-16 sm:px-8">
          <div className="h-8 w-2/3 animate-pulse rounded-card bg-line" />
          <div className="mt-4 h-4 w-full animate-pulse rounded-card bg-line" />
        </div>
      </div>
    );
  }

  if (error || !spot) {
    const notFound = errorStatus === 404 || (!error && !spot);
    return (
      <div className="grid min-h-screen place-items-center bg-page px-6 text-center">
        <div>
          <h1 className="text-title font-semibold text-ink">
            {notFound ? t("spot.notFound") : t("spot.unavailable")}
          </h1>
          {error && (
            <div className="mt-4 max-w-md">
              <ErrorBanner
                title={notFound ? t("spot.notFoundHint") : t("spot.loadFailed")}
                message={error}
                onRetry={reload}
              />
            </div>
          )}
          <Link to="/" className="mt-4 inline-flex min-h-11 items-center text-body text-ink underline underline-offset-4">
            {t("spot.backOverview")}
          </Link>
        </div>
      </div>
    );
  }

  // All from the backend record — no synthetic data.
  const facilities = facilitiesFromMap(spot.facilities);

  // Most recent posts first — the teaser tile shows the newest one, the
  // "mehr" overlay shows up to three.
  const sortedPosts = sortFeed(posts, "newest", {});
  // The teaser shows the newest post that actually has text — a photo-only
  // post isn't a "comment", and its absence triggers the write-first prompt.

  const tabs = [
    { id: "info", label: t("spot.tabs.info"), href: spotPath(spot, "info") },
    { id: "daten", label: t("spot.tabs.data"), href: spotPath(spot, "daten") },
  ];

  return (
    <div className="spot-detail-page relative min-h-screen min-w-0 max-w-full overflow-x-clip bg-page">
      <LandingHeader
        width="body"
        mobileSpotControls
        left={
          <PinnedPageBack onBack={goBack} photoSelector=".spot-detail-page main > :first-child" />
        }
      />

      <main className="min-w-0 max-w-full">
        {/* Clean hero image — the spot identity (name/region/score) now lives in
            the Info column below, not in an overlay on the photo (Figma Frame_9). */}
        <EditorialHero
          image={spot.hero}
          focal={spot.heroFocal}
          focalMobile={spot.heroFocalMobile}
          rotation={spot.heroRotation}
          imageWidth={spot.heroWidth}
          alt={spot.name}
          credit={spot.heroCredit}
          delivery={spot.heroDelivery}
          frameClassName="h-[clamp(220px,62vw,260px)] sm:aspect-[21/9] sm:h-auto"
        />

        {/* Rendered at native scale at every width. The page used to shrink its
            desktop body with CSS zoom (0.85); the type scale and container
            tokens now size it directly, in whole pixels. */}
        <div
          className="relative [overflow-anchor:none] motion-safe:transition-colors motion-safe:duration-slow"
          style={{ backgroundColor: "var(--sw-page)" }}
        >
        {/* Info and Daten share one page ground since 2026-11-25. */}
        {tabs.length > 0 && <SpotTabs tabs={tabs} />}

        <AnimatePresence
          initial={false}
          mode="popLayout"
        >
          {activeTab === "info" && (
            <motion.div
              key="info"
              variants={tabContentVariants}
              initial="enter"
              animate="center"
              exit="exit"
            >
            {/* Text / Galerie-Kachel / Facilities+Kommentar — drei Spalten */}
            <SectionBand tone="page" pad="md" width="spotBody">
              <div
                className={`spot-detail-content-grid grid min-w-0 gap-x-8 gap-y-10 lg:gap-y-12 ${SPOT_INFO_GRID}`}
                style={{
                  "--spot-gallery-height": galleryHeight ? `${galleryHeight}px` : undefined,
                  "--spot-gallery-right-inset": `${galleryRightInset}px`,
                } as CSSProperties}
              >
                {/* Layout since 2026-12-19. Desktop: the text column
                    (identity, status, the five actions, the description, the
                    safety tile) beside the gallery, the profile column (three
                    facts, the rose, Windmonate, facilities — since
                    2026-12-20) on the right; under them Lage and, beside it,
                    the comments. Phone:
                    identity and actions, facts, description and safety, the
                    rose, the photos, Windmonate, facilities, Lage, comments —
                    what the spot is comes before the conditions, and the
                    photos no longer wait behind the map. The column wrappers
                    are `display: contents` below `lg`, so their pieces take
                    their own place in the phone order — one copy of
                    everything, never a CSS-hidden twin. */}
                <div
                  className={`contents lg:order-1 lg:flex lg:min-w-0 lg:flex-col ${
                    descriptionExpanded ? "lg:self-start" : "lg:h-[var(--spot-gallery-height,630px)] lg:self-start"
                  }`}
                >
                  <div className="order-1 min-w-0 lg:order-none lg:shrink-0">
                    {/* Classification and credit as the eyebrow over the name
                        (2026-12-10), not as a line under it. */}
                    <SpotEditorialClassification spot={spot} className="mb-2" />
                    <SpotTitle spot={spot} />

                    {/* Sports are plain label + check, not filled pills. */}
                    {spot.sports && spot.sports.length > 0 && (
                      <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2">
                        {spot.sports.map((s) => (
                          <span
                            key={s}
                            className="inline-flex items-center gap-1 text-ui font-medium text-ink"
                          >
                            {sportLabel(s)}
                            <CheckCircleIcon checkOnly width={16} height={16} className="text-ink" />
                          </span>
                        ))}
                      </div>
                    )}

                    {/* What the visitor did with the spot — only when true —
                        then the five actions, once, under the sports. */}
                    <SpotStatus spotId={spotId} className="mt-7" />
                    {/* More air above the actions (2026-12-18). */}
                    <SpotActions spot={spot} spotId={spotId} className="mt-10 lg:mt-14" />
                  </div>

                  {/* The safety tile sits under the description again
                      (2026-12-18, reverses 2026-12-17). On desktop it always
                      closes the column at the gallery's foot (mt-auto), even
                      under a short text; a long description clips (with its
                      fade) above it. Phones show both whole. The room is
                      sized for the description length set in AGENTS.md. */}
                  <section
                    aria-label={t("spot.descriptionSection")}
                    className="order-3 flex min-w-0 flex-col lg:order-none lg:mt-10 lg:min-h-0 lg:flex-1"
                  >
                    <SpotDescription
                      text={spot.description || t("spot.noDescription")}
                      onExpandedChange={setDescriptionExpanded}
                      clampBelowLg={false}
                      className="lg:mb-8"
                    />
                    <SpotConditionHints
                      spot={spot}
                      forecast={forecastSummary}
                      className="mt-8 shrink-0 lg:mt-auto"
                    />
                  </section>
                </div>

                <div
                  ref={galleryFrameRef}
                  className={`spot-gallery-compact order-5 w-full min-w-0 justify-self-center lg:order-2 ${
                    descriptionExpanded ? "lg:h-[var(--spot-gallery-height)] lg:self-start" : ""
                  }`}
                >
                  <SpotGalleryTile
                    photos={photos}
                    onOpenGallery={() => setGalleryOpen(true)}
                    galleryTriggerRef={galleryTriggerRef}
                  />
                </div>

                {/* Desktop: the profile column is as tall as the gallery
                    and holds all four (2026-12-20): facts, the rose,
                    Windmonate, the facilities, which end on the gallery's
                    lower edge. The rose takes the height left over and is a
                    square exactly that size (the map only under the rose).
                    Should the four ever not fit, the column grows rather
                    than squeeze the rose below 11rem. */}
                <div className="contents lg:order-3 lg:flex lg:min-h-[var(--spot-gallery-height,630px)] lg:min-w-0 lg:flex-col lg:gap-6 lg:self-start">
                  <aside
                    aria-label={t("spot.profileSection")}
                    className="contents lg:flex lg:min-h-0 lg:min-w-0 lg:flex-1 lg:flex-col lg:gap-6"
                  >
                    <SpotFacts spot={spot} className="order-2 lg:order-none lg:shrink-0" />
                    {spot.coords && <SpotRoseTile coords={spot.coords} hours={roseHours} dayHours={todayHours} fill className="order-4 lg:order-none lg:min-h-[11rem] lg:flex-1" />}
                  </aside>
                  <div className="order-6 min-w-0 lg:order-none lg:shrink-0">
                    <SpotWindMonthsTile spot={spot} spotId={spotId} bestSeason={bestSeason} />
                  </div>
                  <SpotFacilities facilities={facilities} className="order-7 lg:order-none lg:shrink-0" />
                </div>
                  {spot.coords ? (
                    <section ref={mapSlotRef} aria-label={t("ui.location")} className="spot-locator-compact order-8 flex min-w-0 flex-col lg:order-4 lg:col-span-2">
                      {/* No live line and no wind rose on this map since
                          2026-12-12: Lage is about getting there; the
                          conditions live in the Daten tab. */}
                      <div className="min-h-0 min-w-0 lg:flex-1">
                      {mapReady ? (
                        <LocatorMapBoundary coords={spot.coords}>
                          <Suspense fallback={<MapPlaceholder />}>
                            <LocatorMap coords={spot.coords} origin={spot.origin} sports={spot.sports} name={spot.name} timeZone={forecastSummary?.timezone} />
                          </Suspense>
                        </LocatorMapBoundary>
                      ) : (
                        <MapPlaceholder />
                      )}
                      </div>
                    </section>
                  ) : (
                    <div aria-hidden className="order-8 lg:order-4 lg:col-span-2" />
                  )}
                  {/* Desktop: the comments beside Lage. */}
                  <div className="contents lg:order-5 lg:flex lg:min-h-0 lg:min-w-0 lg:flex-col">
                  <div className="order-9 min-w-0 lg:order-none lg:min-h-0 lg:flex-1">
                    <SpotCommentBox
                      spotId={spotId}
                      posts={sortedPosts}
                      onPosted={(tip) => {
                        // A held comment is not public yet, so it must not be
                        // inserted into the list — the composer tells its
                        // author that it is waiting for review instead.
                        if (tip && tip.status !== "pending") addTip(tip);
                        reloadFeed();
                      }}
                      onRemoved={removeTip}
                      onEdited={replaceTip}
                      loading={commentsLoading}
                      error={commentsError}
                    />
                  </div>
                  </div>
              </div>

              {spotId && (
                // 96px visible separation after the location/community group.
                <div className="mt-16 sm:mt-24">
                  <SimilarSpots spotId={spotId} sport={spot.sports?.[0]} />
                </div>
              )}

              {/* Provenance, spelled out: who entered this spot. Sits with the
                  other quiet credits at the foot of the Info tab. */}
              <SpotOriginLine spot={spot} className="mt-12 sm:mt-16" />
            </SectionBand>

            {/* "Karte" floats bottom-centre again (2026-12-19): the Spots map,
                framed on this spot with it already chosen. */}
            {spot.coords && (
              <MapPill to={spotMapHref([spot.coords[1], spot.coords[0]], SPOT_FOCUS_ZOOM, { spot: spot.id })} />
            )}

            <PhotoGalleryOverlay
              open={galleryOpen}
              onClose={() => setGalleryOpen(false)}
              triggerRef={galleryTriggerRef}
              photos={photos}
              spotId={spotId}
            />
            </motion.div>
          )}

          {activeTab === "daten" && (
            <motion.div
              key="daten"
              variants={tabContentVariants}
              initial="enter"
              animate="center"
              exit="exit"
            >
            <DatenPage
              spot={spot}
              live={live}
              liveLoading={liveLoading}
              liveError={liveError}
              liveStale={liveStale}
              onRetryLive={reloadLive}
              forecast={forecast}
              forecastLoading={forecastLoading}
              forecastError={forecastError}
              bestSeason={bestSeason}
            />
            </motion.div>
          )}
        </AnimatePresence>
        </div>
      </main>

      <Footer />
    </div>
  );
}

function MapPlaceholder() {
  return <div role="status" aria-label={i18next.t("spot.mapLoading")} className="h-[clamp(16rem,40svh,20rem)] w-full animate-pulse rounded-card bg-band lg:h-full" />;
}

class LocatorMapBoundary extends Component<
  { children: ReactNode; coords: [number, number] },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Locator map unavailable:", error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const [lat, lng] = this.props.coords;
    const link = mapLinkProps(lat, lng);
    return (
      <div className="grid h-[clamp(16rem,40svh,20rem)] place-items-center bg-band px-6 text-center lg:h-full lg:min-h-[360px]">
        <div>
          <p className="text-ui font-semibold text-ink">{i18next.t("spot.mapUnavailable")}</p>
          <p className="mt-2 text-ui text-muted">{i18next.t("spot.mapUnavailableRest")}</p>
          <a
            href={link.href}
            target={link.target}
            rel={link.rel}
            className="mt-4 inline-flex min-h-11 items-center px-4 py-2 text-ui font-semibold text-ink transition-opacity hover:underline hover:underline-offset-4 hover:opacity-70"
          >
            {i18next.t("spot.openExternalMap")}
          </a>
        </div>
      </div>
    );
  }
}
