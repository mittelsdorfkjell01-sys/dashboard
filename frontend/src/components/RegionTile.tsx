import { Link } from "react-router-dom";
import SpotImage from "./SpotImage";
import { usableMediaUrl, type ImageRecord } from "../lib/api";
import { countryName } from "../lib/flags";
import { sportLabel } from "../lib/labels";
import { t } from "i18next";

/**
 * Region result tile — the region counterpart of SpotCard, built to the same
 * grammar: one framed `aspect-video` image with nothing laid over it, then
 * three quiet lines below (name + spot count, geography, sports). No
 * background, border or shadow on the card itself; no hover motion. Mirrors
 * SpotCard's focus ring and full-tile click target so a region and a spot
 * read as the same product.
 *
 * Unreachable seed image hosts (the `*.local` sentinel) are treated as "no
 * image" so the branded SpotImage fallback field renders instead.
 */
export default function RegionTile({
  slug,
  name,
  country,
  image,
  spotCount,
  sports,
  detail,
}: {
  slug: string;
  name: string;
  country?: string | null;
  image?: string | ImageRecord | null;
  /** Published spots in the region (region.spot_count). */
  spotCount?: number | null;
  /** Unique sports across the region's published spots (region.sports). */
  sports?: string[] | null;
  /** A factual line that replaces the sports line (landing region row). */
  detail?: string | null;
}) {
  const imageRecord = typeof image === "string" ? null : image;
  const usable = usableMediaUrl(typeof image === "string" ? image : image?.url);
  const to = slug ? `/region/${slug}` : "#";
  const geography = countryName(country ?? undefined) || country || "";
  const sportsLine = detail || (sports ?? []).map(sportLabel).join(" · ");

  return (
    <Link
      to={to}
      className="group flex h-full flex-col rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      <div className="relative aspect-video overflow-hidden rounded-card">
        <SpotImage
          src={usable}
          name={name}
          region={geography || undefined}
          width={imageRecord?.width}
          focal={imageRecord?.focal}
          rotation={imageRecord?.rotation}
          compact
        />
      </div>

      <div className="flex flex-1 flex-col gap-0 pt-1.5 sm:pt-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate text-body font-semibold text-ink">{name}</p>
          {typeof spotCount === "number" && (
            <span className="shrink-0 whitespace-nowrap text-ui font-semibold text-ink">
              {spotCount === 1 ? t("ui.spotCountOne") : t("ui.spotCount", { count: spotCount })}
            </span>
          )}
        </div>

        {geography && <p className="truncate text-caption text-muted sm:text-caption">{geography}</p>}

        {sportsLine && (
          <p className={`mt-auto pt-1 text-caption text-muted sm:text-caption ${detail ? "line-clamp-2" : "truncate"}`}>
            {sportsLine}
          </p>
        )}
      </div>
    </Link>
  );
}
