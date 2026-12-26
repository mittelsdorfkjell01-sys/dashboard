import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRecommendations, useSpotsLive } from "../lib/hooks";
import type { RecommendationSurface } from "../lib/api";
import SpotCard from "./SpotCard";

const GRID =
  "grid auto-rows-fr grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-10 lg:grid-cols-5";
/** Landing on phones (`swipeOnPhone`, 2026-12-26): one swipe row from edge to
 *  edge, narrow upright cards, the third one peeking in. From `sm` the grid. */
const SWIPE_GRID =
  "swd-swipe-row -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 sm:mx-0 sm:grid sm:auto-rows-fr sm:grid-cols-3 sm:gap-x-8 sm:gap-y-10 sm:overflow-visible sm:px-0 lg:grid-cols-5";
const CELL = "w-[38vw] shrink-0 snap-start sm:w-auto";
/** Landing row titles: on phones one line in the tab labels' size. */
export const SWIPE_ROW_TITLE = "min-w-0 truncate whitespace-nowrap text-ui font-semibold text-ink sm:text-lead";
/** One full row of the widest (five-column) grid. */
const ROW_TILES = 5;

function RowSkeleton({ swipe }: { swipe: boolean }) {
  return (
    <div className={swipe ? SWIPE_GRID : GRID} aria-hidden>
      {Array.from({ length: ROW_TILES }).map((_, index) => (
        <div key={index} className={swipe ? CELL : undefined}>
          <div className={`${swipe ? "aspect-[2/3] sm:aspect-video" : "aspect-video"} animate-pulse rounded-card bg-band`} />
          <div className="space-y-2 pt-3">
            <div className="h-3.5 w-2/3 animate-pulse rounded-card bg-band" />
            <div className="h-2 w-1/3 animate-pulse rounded-card bg-band" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function RecommendationRow({
  title,
  surface,
  sport = "kitesurf",
  personalized = true,
  regionId,
  month,
  weeks,
  action,
  className = "",
  defer = false,
  hideHeader = false,
  swipeOnPhone = false,
  maxTiles = ROW_TILES,
  onVisibilityChange,
}: {
  title: string;
  surface: RecommendationSurface;
  /** Personalized only for kitesurf today; other sports fall back to the
   *  existing per-sport scoring once the backend surfaces support them. */
  sport?: string;
  /** False ranks like a logged-out visitor (ignore the rider's profile). */
  personalized?: boolean;
  regionId?: string;
  month?: number;
  weeks?: string;
  action?: ReactNode;
  className?: string;
  /** Delay network and live-weather work until the row approaches the viewport. */
  defer?: boolean;
  /** Suppress the row's own title/action header (rendered by the parent instead). */
  hideHeader?: boolean;
  /** Landing: a swipe row of upright cards and a one-line small title on phones. */
  swipeOnPhone?: boolean;
  /** Most spots to show. Above five the grid wraps into further rows, in the
   *  order the backend ranks them (strongest first, left to right). */
  maxTiles?: number;
  /** Keep parent-owned chrome in sync when this category has no usable data. */
  onVisibilityChange?: (visible: boolean) => void;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [inRange, setInRange] = useState(!defer);

  useEffect(() => {
    if (!defer || inRange) return;
    const section = sectionRef.current;
    if (!section || !("IntersectionObserver" in window)) {
      setInRange(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setInRange(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [defer, inRange]);

  const requestEnabled = !defer || inRange;
  const { data, loading } = useRecommendations({
    sport,
    surface,
    region_id: regionId,
    month,
    weeks,
    limit: maxTiles,
    personalized: personalized ? undefined : false,
  }, requestEnabled);
  const spots = (data ?? []).slice(0, maxTiles);
  const [loadLive, setLoadLive] = useState(false);

  useEffect(() => {
    if (!requestEnabled || !spots.length || loadLive) return;
    const section = sectionRef.current;
    if (!section || !("IntersectionObserver" in window)) {
      setLoadLive(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setLoadLive(true);
          observer.disconnect();
        }
      },
      { rootMargin: "0px" },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [requestEnabled, spots.length, loadLive]);

  // A category is useful while it loads or when it has data. Once the request
  // settles without rows, hide the complete category instead of exposing an
  // error/empty panel. Live weather is fetched only when its cards enter view.
  const visible = loading || spots.length > 0;
  useEffect(() => {
    if (requestEnabled) onVisibilityChange?.(visible);
  }, [onVisibilityChange, requestEnabled, visible]);

  const { data: live } = useSpotsLive(spots.map((spot) => spot.id), requestEnabled && loadLive);

  if (!requestEnabled) {
    return (
      <section ref={sectionRef} className={className} data-recommendation-surface={surface}>
        {!hideHeader && (
          <div className="mb-4 flex min-h-11 items-center justify-between gap-4">
            <h2 className={swipeOnPhone ? SWIPE_ROW_TITLE : "text-lead font-semibold text-ink"}>{title}</h2>
            {action}
          </div>
        )}
        <RowSkeleton swipe={swipeOnPhone} />
      </section>
    );
  }

  if (!loading && spots.length === 0) return null;

  return (
    <section ref={sectionRef} className={className} data-recommendation-surface={surface}>
      {/* `hideHeader` has to hold here too, not only in the loading and error
          branches: the landing's first row borrows the section heading beside
          the filter icon, so rendering this one as well printed the title
          twice as soon as the data arrived. */}
      {!hideHeader && (
        <div className="mb-4 flex min-h-11 items-center justify-between gap-4">
          <h2 className={swipeOnPhone ? `${SWIPE_ROW_TITLE} sm:text-title` : "text-title font-semibold text-ink"}>{title}</h2>
          {action}
        </div>
      )}
      {loading ? (
        <RowSkeleton swipe={swipeOnPhone} />
      ) : (
        <div className={swipeOnPhone ? SWIPE_GRID : GRID}>
          {spots.map((spot) => swipeOnPhone ? (
            <div key={spot.id} className={CELL}>
              <SpotCard spot={spot} live={live?.get(spot.id)} surface={surface} eager={false} portraitOnPhone />
            </div>
          ) : (
            <SpotCard key={spot.id} spot={spot} live={live?.get(spot.id)} surface={surface} eager={false} />
          ))}
        </div>
      )}
    </section>
  );
}
