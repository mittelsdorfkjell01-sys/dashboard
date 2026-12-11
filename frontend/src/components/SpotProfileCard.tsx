import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import Facilities from "./Facilities";
import { bottomTypeLabel, levelLabel, waterTypeLabel, windDirectionLabel } from "../lib/labels";
import type { Facility, Spot } from "../lib/types";
import { spotPath } from "../lib/spotRoutes";
import { formatMonthDayRange, seasonMonths } from "../lib/bestSeason";
import { t } from "i18next";

/** Month initials for the strip; the same twelve letters in German and English. */
const MONTH_INITIALS = "JFMAMJJASOND".split("");

type Item = { label: string; value: string };

/**
 * The Info tab's profile column, beside the community gallery (2026-12-08):
 *
 *   1. "Beste Reisezeit" as a tile — label, the window, and a strip of the
 *      twelve months with the window's months filled. The whole tile links to
 *      the Windmonate chart; no explanatory sentence, the strip says it.
 *   2. The spot's actions (save, share, visited, trip, edit), passed in as
 *      `actions` so the row is still rendered exactly once (see SpotActions).
 *   3. Level, water, bottom and best wind direction as two-by-two tiles, at
 *      every width — the same band as on phones.
 *   4. The facilities.
 *
 * On `lg` the page stretches the column to the gallery's height and the four
 * blocks share the free space between them (`justify-between`).
 */
export default function SpotProfileCard({
  spot,
  bestSeason = null,
  facilities = [],
  actions,
  className = "",
}: {
  spot: Spot;
  bestSeason?: { start_date: string; end_date: string } | null;
  facilities?: Facility[];
  /** The action row, placed between the season tile and the facts. */
  actions?: ReactNode;
  className?: string;
}) {
  const items: Item[] = [
    { label: t("spot.profile.level"), value: (spot.level ?? []).map(levelLabel).join(", ") },
    { label: t("spot.profile.water"), value: (spot.waterTypes ?? []).map(waterTypeLabel).join(", ") },
    { label: t("spot.profile.bottom"), value: (spot.bottomType ?? []).map(bottomTypeLabel).join(", ") },
    {
      label: t("spot.profile.bestDirection"),
      value: (spot.bestWindDirections ?? []).map(windDirectionLabel).join(", "),
    },
  ].filter((i) => Boolean(i.value));

  if (items.length === 0 && !bestSeason && facilities.length === 0 && !actions) return null;
  const months = bestSeason ? seasonMonths(bestSeason.start_date, bestSeason.end_date) : null;

  return (
    <div className={`flex min-w-0 flex-col gap-6 ${className}`}>
      {bestSeason && months && (
        /* One tile, one link: the window and where it sits in the year. The
           tile lifts itself by one tone step (The Unframed Tile Rule); the
           filled months are the accent, the rest a hairline tone. */
        <Link
          to={`${spotPath(spot, "daten")}#windmonate`}
          className="block min-w-0 rounded-card bg-tile px-4 py-4 transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-micro font-medium uppercase tracking-caps text-muted">
              {t("spot.profile.bestSeason")}
            </span>
            <span className="text-ui font-semibold text-ink">
              {formatMonthDayRange(bestSeason.start_date, bestSeason.end_date)}
            </span>
          </span>
          <span className="sr-only">, {t("spot.profile.windMonths")}</span>
          <span aria-hidden className="mt-3 grid grid-cols-12 gap-0.5">
            {months.map((on, index) => (
              <span key={index} className="flex min-w-0 flex-col items-center gap-1">
                <span className={`h-1.5 w-full rounded-full ${on ? "bg-accent" : "bg-line"}`} />
                <span className={`text-micro ${on ? "text-ink" : "text-muted"}`}>
                  {MONTH_INITIALS[index]}
                </span>
              </span>
            ))}
          </span>
        </Link>
      )}

      {actions}

      {/* Two by two at every width: label over reading, one tone step, no
          frame (DESIGN.md, The Unframed Tile Rule). Two per row so a value
          like "Fortgeschritten" stays on one line; `auto-rows-fr` squares the
          rows off, and the content hangs from the top so labels line up. */}
      {items.length > 0 && (
        <div className="grid auto-rows-fr grid-cols-2 gap-2">
          {items.map((item) => (
            <dl
              key={item.label}
              className="flex min-h-[5.5rem] min-w-0 flex-col rounded-card bg-tile px-3 py-4 lg:min-h-[6.5rem] lg:py-5"
            >
              <dt className="hyphens-auto break-words text-micro font-medium uppercase tracking-caps leading-tight text-muted">
                {item.label}
              </dt>
              <dd className="mt-1.5 min-w-0 hyphens-auto break-words text-caption font-normal leading-snug text-ink">
                {item.value}
              </dd>
            </dl>
          ))}
        </div>
      )}

      {/* Facilities, the column's last block: a heading and a list on the
          page, no frame and no rules between the rows (The Earned Line Rule). */}
      {facilities.length > 0 && (
        <div className="min-w-0">
          <h2 className="text-caption font-medium uppercase tracking-caps text-muted">
            {t("spot.profile.facilities")}
          </h2>
          <div className="mt-3">
            <Facilities items={facilities} variant="table" />
          </div>
        </div>
      )}
    </div>
  );
}
