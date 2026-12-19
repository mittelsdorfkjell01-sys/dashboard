import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Spot } from "../lib/types";
import { spotPath } from "../lib/spotRoutes";
import { useWindClimatology } from "../lib/hooks";
import { seasonMonths } from "../lib/bestSeason";
import { highlightedMonths, monthlyShare } from "../lib/windMonths";
import { useOptionalUnits } from "../context/PrefsContext";
import { windValue, type WindUnit } from "../lib/units";
import { currentLocale } from "../lib/i18n/locale";
import CornerArrow from "./rose/CornerArrow";

/** Month initials; the same twelve letters in German and English. */
const MONTH_INITIALS = "JFMAMJJASOND".split("");
const UNIT_LABEL: Record<WindUnit, string> = { kn: "kn", bft: "Bft", ms: "m/s" };

function monthName(index: number): string {
  return new Intl.DateTimeFormat(currentLocale() === "en" ? "en-GB" : "de-DE", { month: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(2026, index, 1)));
}

/** Bar area height in px; the windiest month fills it. */
const BAR_MAX = 56;

/**
 * The Windmonate teaser in the profile column (2026-12-17): one bar per month
 * for the share of daylight hours with 15–20 kn, no heading row — the line
 * over the bars says what they count, the thin corner arrow says the tile
 * leads on. The whole tile opens Daten → Windmonate.
 *
 * Months in the best season (or, without one, near the windiest month) are
 * set in the accent with their value; the rest stay a quiet tone. Renders
 * nothing until the climatology is ready.
 */
export default function SpotWindMonthsTile({
  spot,
  spotId,
  bestSeason,
  className = "",
}: {
  spot: Spot;
  spotId?: string;
  bestSeason: { start_date: string; end_date: string } | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const units = useOptionalUnits();
  const { data } = useWindClimatology(spotId);
  const shares = useMemo(() => monthlyShare(data?.status === "ready" ? data.sections : null), [data]);
  const max = Math.max(0, ...shares.map((share) => share ?? 0));
  if (max <= 0) return null;
  const season = bestSeason ? seasonMonths(bestSeason.start_date, bestSeason.end_date) : null;
  const marked = highlightedMonths(shares, season);
  const windowLabel = t("spot.windMonthsTile.window", {
    from: windValue(15, units.wind),
    to: windValue(20, units.wind),
    unit: UNIT_LABEL[units.wind],
  });

  return (
    <Link
      to={`${spotPath(spot, "daten")}#windmonate`}
      className={`group block min-w-0 rounded-card bg-tile px-4 py-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${className}`}
    >
      <span className="flex min-w-0 items-center justify-between gap-3">
        <span className="min-w-0 text-caption text-muted">{windowLabel}</span>
        <CornerArrow />
      </span>
      <span className="sr-only">
        {t("spot.windMonthsTile.open")}:{" "}
        {shares
          .map((share, index) => (share == null ? null : `${monthName(index)} ${Math.round(share)} %`))
          .filter(Boolean)
          .join(", ")}
      </span>
      <span aria-hidden className="mt-3.5 grid grid-cols-12 gap-1">
        {shares.map((share, index) => (
          <span key={index} className="flex min-w-0 flex-col items-center gap-1">
            <span className="flex w-full flex-col items-center justify-end gap-0.5" style={{ height: BAR_MAX + 16 }}>
              {marked[index] && share != null && (
                <span className="font-figures text-micro leading-none text-ink-soft">{Math.round(share)}</span>
              )}
              <span
                className={`w-full rounded-t-[3px] rounded-b-[1px] ${marked[index] ? "bg-[var(--sw-rose-wave)]" : "bg-line"}`}
                style={{ height: Math.max(3, Math.round(((share ?? 0) / max) * BAR_MAX)) }}
              />
            </span>
            <span className={`text-micro ${marked[index] ? "text-ink" : "text-muted"}`}>{MONTH_INITIALS[index]}</span>
          </span>
        ))}
      </span>
    </Link>
  );
}
