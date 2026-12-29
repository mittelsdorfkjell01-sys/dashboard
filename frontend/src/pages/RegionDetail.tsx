import { lazy, Suspense, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import "../map.css";
import { framingFor, REGION_FOCUS_ZOOM } from "../weather-map/camera";
import LandingHeader from "../components/LandingHeader";
import { PinnedPageBack } from "../components/ScrollBackButton";
import { ChevronLeftIcon } from "../lib/icons";
import SpotCard from "../components/SpotCard";
import RecommendationRow from "../components/RecommendationRow";
import SimilarRegions from "../components/SimilarRegions";
import SortDropdown from "../components/SortDropdown";
import { EditorialHero, SectionBand, Lede } from "../components/editorial";
import { fromImageRecord } from "../lib/imageCredit";
import { EmptyState, ErrorBanner, SpotGridSkeleton } from "../components/AsyncStates";
import type { RegionInfo } from "../lib/types";
import { usableMediaUrl } from "../lib/api";
import { countryName } from "../lib/flags";
import { useRegionBySlug, useSpots, useSpotsLive } from "../lib/hooks";
import DataHelpLink from "../components/DataHelpLink";
import MapPill from "../components/MapPill";
import { spotMapHref } from "../weather-map/fieldUrlState";
import { useDesktopViewport } from "../lib/useAutoHideHeader";

const PublicMap = lazy(() => import("../public-map/PublicMap"));
import {
  filterSpots,
  filtersToSearchParams,
  parseFilters,
  sortSpots,
  type FilterState,
} from "../lib/filters";


export default function RegionDetail() {
  const { t, i18n } = useTranslation();
  const { slug } = useParams();
  const navigate = useNavigate();
  const goBack = () => (window.history.length > 1 ? navigate(-1) : navigate("/"));
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = parseFilters(searchParams);
  // The map beside the lede is desktop-only; below lg it is a pill that opens
  // the full map, so phones never load MapLibre for a map they cannot see.
  const wideViewport = useDesktopViewport("(min-width: 1024px)");
  const setFilters = (next: FilterState) =>
    setSearchParams(filtersToSearchParams(next), { replace: true });

  const {
    data: backendRegion,
    loading: regionsLoading,
    error: regionsError,
    reload: reloadRegions,
  } = useRegionBySlug(slug);
  const {
    data: spots,
    loading: spotsLoading,
    error: spotsError,
    reload: reloadSpots,
  } = useSpots(backendRegion ? { region_id: backendRegion.id } : {});
  const { data: live } = useSpotsLive((spots ?? []).map((s) => s.id));

  const loading = regionsLoading || (backendRegion && spotsLoading);
  const error = regionsError || spotsError;

  const region: RegionInfo | undefined = useMemo(() => {
    if (!backendRegion) return undefined;
    const rSpots = spots ?? [];
    const withCoords = rSpots.filter((s) => s.coords);
    const center: [number, number] = backendRegion.center
      ? [backendRegion.center.lat, backendRegion.center.lon]
      : withCoords.length
      ? [
          withCoords.reduce((a, s) => a + s.coords![0], 0) / withCoords.length,
          withCoords.reduce((a, s) => a + s.coords![1], 0) / withCoords.length,
        ]
      : [46, 8];
    return {
      slug: backendRegion.slug,
      name: backendRegion.name,
      country: backendRegion.country ?? "",
      spots: rSpots,
      center,
    };
  }, [backendRegion, spots]);

  if (loading) {
    return (
      <div className="relative min-h-screen bg-page">
        <LandingHeader />
        <div className="hero-h w-full animate-pulse bg-ink-soft" />
        <div className="mx-auto max-w-page px-4 pt-16 sm:px-8">
          <div className="mb-10 h-8 w-64 animate-pulse rounded-card bg-line" />
          <SpotGridSkeleton />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="relative min-h-screen bg-page">
        <LandingHeader onLight />
        <div className="mx-auto max-w-page px-4 pt-32 sm:px-8">
          <ErrorBanner
            message={error}
            onRetry={() => {
              reloadRegions();
              reloadSpots();
            }}
          />
        </div>
      </div>
    );
  }

  if (!region || !backendRegion) {
    return (
      <div className="relative min-h-screen bg-page">
        <LandingHeader onLight />
        <div className="grid min-h-screen place-items-center px-6 text-center">
          <div>
            <h1 className="text-title font-semibold text-ink">{t("region.notFound")}</h1>
            {/* Arrow and word like the filter's step back, in regular weight
                (2026-12-28; before an underlined text link). */}
            <Link to="/" className="mt-4 inline-flex min-h-[3.375rem] items-center gap-2.5 pr-2 text-body text-ink transition-opacity hover:opacity-70">
              <ChevronLeftIcon aria-hidden className="h-3.5 w-3.5" />
              {t("region.backOverview")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Same rule as spot texts (lib/adapt.ts, localizedEditorialText): German is
  // the source, a missing English version falls back to it instead of
  // replacing the text with a "pending" note.
  const germanDescription = backendRegion.description?.trim() ?? "";
  const description =
    i18n.resolvedLanguage === "en"
      ? backendRegion.description_en?.trim() || germanDescription
      : germanDescription;

  // A spot photo must not silently present itself as representative of a whole
  // region. Without a reviewed region image, use the designed fallback.
  const regionImage = usableMediaUrl(backendRegion.image?.url);
  const heroImage = regionImage;
  const heroFocal = backendRegion.image?.focal ?? null;
  const heroFocalMobile = backendRegion.image?.focal_mobile ?? null;
  const heroRotation = backendRegion.image?.rotation ?? 0;
  const heroWidth = backendRegion.image?.width ?? null;
  const heroCredit = regionImage ? fromImageRecord(backendRegion.image) : null;
  const heroDelivery = backendRegion.image?.delivery;

  const withCoords = region.spots.filter((s) => s.coords);
  // Framed so every spot of the region is in view (falls back to the region
  // centre when no spot has coordinates yet).
  const mapFrame = withCoords.length
    ? framingFor(withCoords.map((spot) => spot.coords!)) ?? { center: [region.center[1], region.center[0]] as [number, number], zoom: REGION_FOCUS_ZOOM }
    : null;
  const gridSpots = sortSpots(filterSpots(region.spots, filters), filters.sort);
  const spotCount = t("region.spotCount", { count: region.spots.length });

  return (
    <div className="region-detail-page relative min-h-screen bg-page">
      <LandingHeader />

      <main>
        <EditorialHero
          image={heroImage}
          focal={heroFocal}
          focalMobile={heroFocalMobile}
          rotation={heroRotation}
          imageWidth={heroWidth}
          alt={region.name}
          credit={heroCredit}
          delivery={heroDelivery}
        >
          {/* Pinned where it first stands, under the header's tagline
              (2026-12-06): it stays at this height while the page scrolls. */}
          <PinnedPageBack onBack={goBack} photoSelector=".region-detail-page main > :first-child" className="-ml-1" />
        </EditorialHero>

        {/* Region identity (2026-12-06): the name with its country beside it
            on the same baseline — the same address line as a spot title —
            and the number of spots underneath. The breadcrumb is gone: the
            country sits by the name, the way back is the pinned arrow. */}
        <div className="mx-auto max-w-page px-4 pt-6 sm:px-8">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-heading font-semibold leading-tight text-balance text-ink sm:text-heading-lg">
              {region.name}
            </h1>
            {region.country && (
              <p className="whitespace-nowrap text-caption leading-tight text-ink-soft/80 sm:text-ui">
                {countryName(region.country) ?? region.country}
              </p>
            )}
          </div>
          {spotCount && (
            <p className="mt-1 text-body font-medium text-ink-soft">{spotCount}</p>
          )}
        </div>

        {/* Lede */}
        {/* Lede with the region's spot map beside it (Entwurf A, 2026-12-07):
            framed on all of the region's spots, Spots only, no layer switch.
            Below lg the map is the bottom pill instead. */}
        <SectionBand tone="page" pad="md">
          <div className="grid items-start gap-10 lg:grid-cols-2">
            <Lede>{description || t("region.descriptionPending")}</Lede>
            {mapFrame && wideViewport && (
              <div className="relative h-[360px] w-full overflow-hidden rounded-card">
                <Suspense fallback={<div className="h-full w-full animate-pulse bg-band" />}>
                  <PublicMap embedded={{ ...mapFrame, spotsOnly: true }} />
                </Suspense>
              </div>
            )}
          </div>
        </SectionBand>

        <SectionBand tone="page" pad="md" width="spotBody">
          <RecommendationRow
            title={t("region.top", { name: region.name })}
            surface="region"
            regionId={backendRegion.id}
          />
        </SectionBand>

        {/* No region aggregation until a V2 product rule has been defined. */}
        <SectionBand tone="band" heading={t("region.when")} pad="md" id="season">
          <p className="text-body text-muted">{t("region.windUnknown")}</p>
          <DataHelpLink anchor="regionale-windverfuegbarkeit">{t("region.windHelp")}</DataHelpLink>
        </SectionBand>

        {/* Die Spots — same body width as the spot detail page's content frame. */}
        <SectionBand tone="page" pad="md" width="spotBody">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line/70 pb-5">
            <h2 className="text-heading font-semibold leading-tight text-ink text-balance sm:text-heading-lg">
              {t("region.spots")}
            </h2>
            <SortDropdown value={filters} onChange={setFilters} />
          </div>
          {gridSpots.length === 0 ? (
            <div className="mt-8">
              <EmptyState message={t("region.noSpots")} />
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5">
              {gridSpots.map((spot) => (
                <SpotCard
                  key={spot.id}
                  spot={spot}
                  live={live?.get(spot.id)}
                  surface="region"
                />
              ))}
            </div>
          )}
        </SectionBand>

        {/* Ähnliche Regionen */}
        <SectionBand tone="white">
          <SimilarRegions region={region} />
        </SectionBand>
      </main>

      {mapFrame && (
        <MapPill
          to={spotMapHref(mapFrame.center, mapFrame.zoom, { spotsOnly: true })}
          className="text-ink lg:hidden"
        />
      )}
    </div>
  );
}
