import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useRecommendedRegions } from "../lib/hooks";
import RegionTile from "./RegionTile";

const GRID =
  "grid auto-rows-fr grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-8 sm:gap-y-10 lg:grid-cols-5";
const MAX_TILES = 5;

/**
 * Landing row "Interessante Regionen der nächsten 10 Tage" (2026-12-07).
 * Regions whose spots meet the same published threshold as the spot rows above
 * (wind 13–35 kn, or swell from 0.8 m at 8 s) on the most forecast days. Each
 * tile states the count as a fact: how many spots, on how many days — never a
 * score. Same grid and quiet tile grammar as the spot rows; hidden when no
 * region qualifies.
 */
export default function LandingRegionRow({
  sport,
  className = "",
}: {
  /** A sport key, or "all" for the cross-sport aggregate. */
  sport: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const sectionRef = useRef<HTMLElement | null>(null);
  const [inRange, setInRange] = useState(false);

  useEffect(() => {
    if (inRange) return;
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
  }, [inRange]);

  const { data, loading } = useRecommendedRegions({ sport, limit: MAX_TILES }, inRange);
  const regions = (data ?? []).slice(0, MAX_TILES);
  if (inRange && !loading && regions.length === 0) return null;

  const spotsKey =
    sport === "surf"
      ? "recommendations.regionSpotsWave"
      : sport === "all"
        ? "recommendations.regionSpotsAny"
        : "recommendations.regionSpotsWind";

  return (
    <section ref={sectionRef} className={className} data-recommendation-surface="regions">
      <div className="mb-4 flex min-h-11 items-center justify-between gap-4">
        <h2 className="text-title font-semibold text-ink">{t("recommendations.regionsTitle")}</h2>
      </div>
      {!inRange || loading ? (
        <div className={GRID} aria-hidden>
          {Array.from({ length: MAX_TILES }).map((_, index) => (
            <div key={index}>
              <div className="aspect-video animate-pulse rounded-card bg-band" />
              <div className="space-y-2 pt-3">
                <div className="h-3.5 w-2/3 animate-pulse rounded-card bg-band" />
                <div className="h-2 w-1/3 animate-pulse rounded-card bg-band" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className={GRID}>
          {regions.map((region) => (
            <RegionTile
              key={region.id}
              slug={region.slug}
              name={region.name}
              country={region.country}
              image={region.image}
              spotCount={region.spot_count}
              detail={`${t(spotsKey, { count: region.qualifying_spots })} ${t(
                "recommendations.regionDays",
                { count: region.qualifying_days },
              )}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
