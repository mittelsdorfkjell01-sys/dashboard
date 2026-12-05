import { Link } from "react-router-dom";
import Facilities from "./Facilities";
import { bottomTypeLabel, levelLabel, waterTypeLabel, windDirectionLabel } from "../lib/labels";
import type { Facility, Spot } from "../lib/types";
import { ChevronRightIcon } from "../lib/icons";
import { spotPath } from "../lib/spotRoutes";
import { formatMonthDayRange } from "../lib/bestSeason";
import { t } from "i18next";

type Item = { label: string; value: string };

/**
 * The Info tab's profile column, beside the community gallery.
 *
 * Read from the foot up (2026-12-05): the facilities end flush with the
 * gallery's bottom edge, the four spec cards (level, water, bottom, best wind
 * direction) stand directly above them, and the safety notices — rendered by
 * the page above this card — head the column. From `lg` the card takes the
 * column height left under the notices and pushes its specs + facilities
 * block down with `mt-auto`, so the bottom edge holds at any gallery size.
 *
 * "Beste Reisezeit" keeps its own block at the top of the card when the spot
 * has a climatology for it — it is a different kind of statement (a derived
 * window, with a link into the chart), not another label/value pair.
 */
export default function SpotProfileCard({
  spot,
  bestSeason = null,
  facilities = [],
  className = "",
}: {
  spot: Spot;
  bestSeason?: { start_date: string; end_date: string } | null;
  facilities?: Facility[];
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

  if (items.length === 0 && !bestSeason && facilities.length === 0) return null;

  return (
    <div className={`flex min-w-0 flex-col gap-4 ${className}`}>
      {bestSeason && (
        <div className="min-w-0">
          <p className="text-caption font-medium uppercase tracking-caps text-muted">
            {t("spot.profile.bestSeason")}
          </p>
          <p className="mt-1.5 break-words text-lead font-semibold leading-[1.15] text-ink">
            {formatMonthDayRange(bestSeason.start_date, bestSeason.end_date)}
          </p>
          <p className="mt-1 text-caption leading-snug text-muted">
            {t("spot.profile.bestSeasonNote")}
          </p>
          <Link
            to={`${spotPath(spot, "daten")}#windmonate`}
            className="mt-2 inline-flex items-center gap-0.5 text-caption font-medium text-accent transition-opacity hover:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {t("spot.profile.windMonths")} <ChevronRightIcon width={14} height={14} />
          </Link>
        </div>
      )}

      {/* Specs and facilities, hung from the column's foot. */}
      <div className="flex min-w-0 flex-col gap-6 lg:mt-auto">
        {/* Phones put the four facts side by side as one band of tiles, label
            over value: on a narrow screen the column is the whole page width,
            and four full-width rows cost four scroll-lengths for twelve words.

            Stroke only, never a fill (DESIGN.md, The No Tile Background Rule):
            the outline is what separates four equal values standing next to
            each other, and that is the whole job it has.

            Two per row, two rows. Four across fit the width but not the
            words: a 390px phone left about 67px of text per tile, and no
            readable size fits "Fortgeschritten" in that, so every long value
            broke into syllables. At two per row each value stands on one line.

            No frame (DESIGN.md, The Unframed Tile Rule): one step of tone
            lifts the tile off the page — `--sw-tile`, which moves 2% away from
            `--sw-page` in whichever direction the theme has room (down on the
            light page, up on the dark one). The tone carries the whole
            separation, so the tile is given real room inside rather than a
            hairline around it.

            The two lines are a label and a reading, and they now look like it:
            the label keeps the house versal spacing at the 10px rung, the
            reading sits a step above it at 12px. Same size for both, pressed
            together, was what made the block read as scrappy. `auto-rows-fr`
            squares the two rows off against each other, and the content hangs
            from the top so the labels line up across a row even when one of
            them wraps. From `lg` the column
            is a column again: label left, reading right. */}
        <div className="grid auto-rows-fr grid-cols-2 gap-2 lg:flex lg:flex-col lg:gap-2">
          {items.map((item) => (
            <dl
              key={item.label}
              className="flex min-w-0 flex-col rounded-card bg-tile px-3 py-3.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4 lg:px-4 lg:py-3"
            >
              <dt className="hyphens-auto break-words text-micro font-medium uppercase tracking-caps leading-tight text-muted lg:shrink-0 lg:hyphens-none lg:text-caption">
                {item.label}
              </dt>
              <dd className="mt-1.5 min-w-0 hyphens-auto break-words text-caption font-normal leading-snug text-ink lg:mt-0 lg:text-right">
                {item.value}
              </dd>
            </dl>
          ))}
        </div>

        {/* Facilities, the column's last block, flush with the gallery's
            bottom edge. No frame, no fill, no rules between the rows — a
            heading and a list, standing on the page like the rest of the
            column (DESIGN.md, The No Tile Background Rule / The Earned Line
            Rule). Six amenities of the same kind need spacing to be read as
            a list, not a grid drawn around them. */}
        {facilities.length > 0 && (
          <div className="min-w-0">
            <h2 className="text-caption font-medium uppercase tracking-caps text-muted">
              {t("spot.profile.facilities")}
            </h2>
            <div className="mt-2">
              <Facilities items={facilities} variant="table" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
