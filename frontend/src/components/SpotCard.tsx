import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import type { Spot } from "../lib/types";
import type { LiveConditionsRead } from "../lib/api";
import { sportLabelShort } from "../lib/labels";
import { countryName } from "../lib/flags";
import SpotImage from "./SpotImage";
import SpotOriginMark from "./SpotOriginMark";
import { spotPath } from "../lib/spotRoutes";
import { prefetchSpotDetail } from "../lib/spotDetailPrefetch";
import { currentWindPresentation } from "../lib/liveWindPresentation";
import { useOptionalUnits } from "../context/PrefsContext";
import { windValue as fmtWindValue, WIND_UNIT_SUFFIX, waveValue as fmtWaveValue, WAVE_UNIT_SUFFIX } from "../lib/units";
import { trackEvent } from "../lib/events";
import { intlLocale } from "../lib/i18n/locale";
import { t } from "i18next";

const recordedImpressions = new Set<string>();

/**
 * The one spot-tile layout used everywhere a spot is browsed: landing grid,
 * top-spots row, region grid, similar-spots, and (via `compact`) the map
 * popup/strip. No background, border or shadow — the rounded image is the
 * only framed element; the card itself is a plain link over the page
 * surface. No hover treatment on the card (no bg change) — the whole tile
 * is the tap target, `focus-visible` covers keyboard/a11y.
 *
 * Every tile shows wind (kn) with wave height (m) stacked below it. Wind
 * gets a live green-dot reading when the caller passes `live` (see
 * lib/hooks.ts's useSpotsLive, chunked to the `/spots/live` endpoint's
 * 20-id cap); otherwise it falls back to the typical/editorial figure.
 * Wave height shows only when the spot carries a typical value; a missing
 * figure is left out instead of a permanent "— m" (review F7, 2026-12-05).
 * Whether the wind figure is the current reading (with its time) or the
 * typical value is spelled out for screen readers and as a tooltip; the green
 * dot is only a visual echo of "current", never the sole carrier.
 *
 * `compact` is the map popup/strip treatment: image + name/figure row only —
 * no room there for region, sports or best-months.
 */
export default function SpotCard({
  spot,
  compact = false,
  mapRail = false,
  live,
  preferLiveWind = false,
  eager = true,
  surface,
  portraitOnPhone = false,
}: {
  spot: Spot;
  /** Landing rows on phones (2026-12-26): a narrow card in a swipe row, its
   *  image upright 2:3; from `sm` the usual 16:9 grid card. */
  portraitOnPhone?: boolean;
  compact?: boolean;
  /** Public /map rail: the landing card's size and image, but its foot is
   *  the name and the place alone — no wind, no wave, no sports. The map
   *  already answers "how is it", the tile only answers "which spot". */
  mapRail?: boolean;
  live?: LiveConditionsRead;
  /** Wind-map surfaces may opt into the analyzed product; browse cards stay on current. */
  preferLiveWind?: boolean;
  /** Start the image request immediately once this card is mounted. */
  eager?: boolean;
  /** Recommendation/search context for score-private interaction events. */
  surface?: string;
}) {
  const linkRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    if (!surface || !linkRef.current || !("IntersectionObserver" in window)) return;
    const eventKey = `${surface}:${spot.id}`;
    if (recordedImpressions.has(eventKey)) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || entry.intersectionRatio < 0.5) return;
        recordedImpressions.add(eventKey);
        trackEvent("impression", { spotId: spot.id, surface });
        observer.disconnect();
      },
      { threshold: 0.5 },
    );
    observer.observe(linkRef.current);
    return () => observer.disconnect();
  }, [spot.id, surface]);
  const sports = (spot.sports ?? []).map(sportLabelShort).join(" · ");
  const regionLine = [spot.regionName, countryName(spot.regionCountry ?? undefined)]
    .filter(Boolean)
    .join(" · ");

  const units = useOptionalUnits();
  const presentedWind = currentWindPresentation(live);
  const windLive = preferLiveWind && presentedWind.status !== "unavailable"
    ? presentedWind.windKt
    : live?.current.wind;
  const windValue = windLive ?? spot.typicalWindKt;
  const windIsLive = windLive != null;
  const waveValue = spot.typicalWaveHeightM;
  const adjustedLiveWind = preferLiveWind && presentedWind.status === "station_adjusted";
  const windStatus = windValue == null ? undefined : windIsLive ? liveWindStatus(live?.time) : t("ui.windTypical");

  return (
    <Link
      ref={linkRef}
      to={spotPath(spot)}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") prefetchSpotDetail(spot.slug);
      }}
      onFocus={() => prefetchSpotDetail(spot.slug)}
      onTouchStart={() => prefetchSpotDetail(spot.slug)}
      onClick={() => {
        if (surface) trackEvent("click", { spotId: spot.id, surface });
      }}
      className="group flex h-full flex-col rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      <div className={`relative overflow-hidden rounded-card ${portraitOnPhone ? "aspect-[2/3] sm:aspect-video" : "aspect-video"}`}>
        <SpotImage
          src={spot.image}
          name={spot.name}
          region={spot.region}
          width={spot.heroWidth}
          focal={spot.heroFocal}
          rotation={spot.heroRotation}
          eager={eager}
          compact
          // The upright crop of a landscape photo needs it ~1.5× wider than
          // the 38vw card: it is cut from the photo's full height.
          sizes={portraitOnPhone ? "(max-width: 639px) 100vw, (max-width: 1023px) 33vw, 20vw" : undefined}
        />
      </div>

      <div className={`flex flex-1 flex-col ${compact ? "gap-0 pt-1.5" : "gap-0 pt-1.5 sm:pt-2"}`}>
        {/* The name owns the whole first line (2026-12-19) and stays on it:
            a name wider than the tile ends in an ellipsis instead of wrapping
            onto a second line (2026-12-24), so every tile in a row has the
            same foot. The figures sit one line down, to the right of region
            (wind) and sports (wave). The compact map tile has no second line,
            so its wind keeps its place beside the name. */}
        <div className="flex items-baseline justify-between gap-3">
          <p
            className={`flex min-w-0 items-baseline gap-1.5 font-semibold text-ink ${compact ? "text-ui" : "text-body"}`}
          >
            <span className="min-w-0 truncate" title={spot.name}>{spot.name}</span>
            <SpotOriginMark origin={spot.origin} />
          </p>
          {compact && !mapRail && windValue != null && (
            <div className="flex shrink-0 items-baseline gap-1 whitespace-nowrap" title={windStatus}>
              <span className="sr-only">{windStatus}: </span>
              {windIsLive && (!preferLiveWind || adjustedLiveWind) && <span aria-hidden className="inline-block h-1.5 w-1.5 translate-y-[-1px] rounded-full bg-green" />}
              <span className="text-ui font-semibold text-ink">{fmtWindValue(windValue, units.wind)}</span>
              <span className="text-caption text-ink-soft">{WIND_UNIT_SUFFIX[units.wind]}</span>
            </div>
          )}
        </div>

        {mapRail && regionLine && (
          <p className="min-w-0 truncate text-caption text-muted sm:text-caption">{regionLine}</p>
        )}

        {!compact && !mapRail && (regionLine || windValue != null) && (
          <div className="flex items-baseline justify-between gap-3">
            <p className="min-w-0 truncate text-caption text-muted sm:text-caption">{regionLine}</p>
            {windValue != null && (
            <div className="flex shrink-0 items-baseline gap-1 whitespace-nowrap" title={windStatus}>
              <span className="sr-only">{windStatus}: </span>
              {windIsLive && (!preferLiveWind || adjustedLiveWind) && <span aria-hidden className="inline-block h-1.5 w-1.5 translate-y-[-1px] rounded-full bg-green" />}
              <span className="text-ui font-semibold text-ink">{fmtWindValue(windValue, units.wind)}</span>
              <span className="text-caption text-ink-soft">{WIND_UNIT_SUFFIX[units.wind]}</span>
            </div>
          )}
          </div>
        )}

        {!compact && !mapRail && (sports || waveValue != null) && (
          // Directly under region and country (2026-12-24), not pushed to the
          // tile's foot.
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            {/* `block` so `truncate` actually clips: an inline <span> ignores
                overflow, letting a full sports list spill past the card edge. */}
            <span className="block min-w-0 truncate text-caption text-muted sm:text-caption">{sports}</span>
            {waveValue != null && (
              <div className="flex shrink-0 items-baseline gap-1 whitespace-nowrap" title={t("ui.waveTypical")}>
                <span className="sr-only">{t("ui.waveTypical")}: </span>
                <span className="text-ui font-semibold text-ink">{fmtWaveValue(waveValue, units.wave)}</span>
                <span className="text-caption text-ink-soft">{WAVE_UNIT_SUFFIX[units.wave]}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </Link>
  );
}

/** "Wind aktuell, Stand 14:00" — the reading's valid time in the visitor's
 *  clock, or no time at all when the API did not send a usable one. */
function liveWindStatus(time: string | null | undefined): string {
  const at = time ? new Date(time) : null;
  if (!at || Number.isNaN(at.getTime())) return t("ui.windNow");
  const clock = new Intl.DateTimeFormat(intlLocale(), { hour: "2-digit", minute: "2-digit" }).format(at);
  return t("ui.windNowAt", { time: clock });
}
