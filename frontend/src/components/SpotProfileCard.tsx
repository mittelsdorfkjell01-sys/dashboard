import Facilities from "./Facilities";
import { bottomTypeLabel, levelLabel, waterTypeLabel } from "../lib/labels";
import type { Facility, Spot } from "../lib/types";
import { t } from "i18next";

/**
 * The spot's profile facts as three tiles in one row (2026-12-17): level,
 * water, bottom. "Beste Windrichtung" left this row — the wind-and-waves rose
 * under it shows the wind itself. Label over reading, one tone step, no frame
 * (DESIGN.md, The Unframed Tile Rule); `auto-rows-fr` squares the tiles off
 * and the content hangs from the top so the labels line up.
 */
export function SpotFacts({ spot, className = "" }: { spot: Spot; className?: string }) {
  const items = [
    { label: t("spot.profile.level"), value: (spot.level ?? []).map(levelLabel).join(", ") },
    { label: t("spot.profile.water"), value: (spot.waterTypes ?? []).map(waterTypeLabel).join(", ") },
    { label: t("spot.profile.bottom"), value: (spot.bottomType ?? []).map(bottomTypeLabel).join(", ") },
  ].filter((item) => Boolean(item.value));
  if (items.length === 0) return null;

  return (
    <div
      className={`grid auto-rows-fr gap-2 ${className}`}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((item) => (
        <dl key={item.label} className="flex min-h-[5.5rem] min-w-0 flex-col rounded-card bg-tile px-3 py-4 lg:min-h-[5rem] lg:py-3.5">
          <dt className="hyphens-auto break-words text-micro font-medium uppercase tracking-caps leading-tight text-muted">
            {item.label}
          </dt>
          <dd className="mt-1.5 min-w-0 hyphens-auto text-caption font-normal leading-snug text-ink">
            {item.value}
          </dd>
        </dl>
      ))}
    </div>
  );
}

/**
 * The facilities: a heading and a list on the page, no frame and no rules
 * between the rows (The Earned Line Rule).
 */
export function SpotFacilities({ facilities, className = "" }: { facilities: Facility[]; className?: string }) {
  if (facilities.length === 0) return null;
  return (
    <div className={`min-w-0 ${className}`}>
      <h2 className="text-caption font-medium uppercase tracking-caps text-muted">
        {t("spot.profile.facilities")}
      </h2>
      <div className="mt-3">
        <Facilities items={facilities} variant="table" />
      </div>
    </div>
  );
}
