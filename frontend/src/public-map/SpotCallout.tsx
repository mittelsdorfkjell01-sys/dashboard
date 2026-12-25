import { Link } from "react-router-dom";
import type { Map as MapLibreMap } from "maplibre-gl";
import { t } from "i18next";
import SpotImage from "../components/SpotImage";
import { ChevronRightIcon, EditorialMarkIcon } from "../lib/icons";
import type { Spot } from "../lib/types";
import { isHidden } from "./mapStyle";
import { useMapFrame } from "./useMapFrame";

/** Card width, and how close it may come to the map's sides. */
const WIDTH = 280;
const EDGE = 12;

/**
 * The tapped spot's card, pinned to the spot itself (2026-12-25, variant 1
 * "Sprechblase mit Foto"; before, a bar at the bottom of the map): photo,
 * name and region in one row above the spot, its tip on the spot's disc.
 * The whole card leads to the spot. It follows the camera frame by frame
 * (useMapFrame), slides sideways to stay inside the map near an edge while
 * the tip stays on the spot, and steps aside when the spot is behind the
 * globe.
 */
export default function SpotCallout({ map, spot, editorial, meta, href }: {
  map: MapLibreMap;
  spot: Spot;
  editorial: boolean;
  meta: string;
  href: string;
}) {
  useMapFrame(map);
  if (!spot.coords) return null;
  const [lat, lng] = spot.coords;
  if (isHidden(map, lng, lat)) return null;
  const point = map.project([lng, lat]);
  const width = map.getCanvas().clientWidth;
  const half = Math.min(WIDTH, width - 2 * EDGE) / 2;
  // The card's centre, kept inside the map; the tip keeps to the spot.
  const centre = Math.min(Math.max(point.x, half + EDGE), width - half - EDGE);
  const x = Math.round(point.x);
  const y = Math.round(point.y);
  return (
    <section key={spot.id} aria-label={spot.name} className="swd-pm-callout" style={{ transform: `translate(${x}px, ${y}px)` }}>
      <Link
        to={href}
        className="swd-pm-callout-card"
        style={{ marginLeft: `${Math.round(centre - point.x)}px` }}
        aria-label={t("search.toSpot", { name: spot.name })}
      >
        <span className="swd-pm-callout-photo">
          {/* Without a photo a calm tile: the card fallback's name lettering
              does not fit 56px. */}
          {spot.image
            ? <SpotImage src={spot.image} name={spot.name} region={spot.region} width={spot.heroWidth} focal={spot.heroFocal} rotation={spot.heroRotation} compact />
            : <span className="block h-full w-full bg-band" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-ui font-semibold text-ink">
            <span className="truncate">{spot.name}</span>
            {editorial && <EditorialMarkIcon className="shrink-0 text-caption text-ink-soft" aria-label={t("map.editorialSpot")} role="img" />}
          </span>
          {meta && <span className="block truncate text-caption text-muted">{meta}</span>}
        </span>
        <ChevronRightIcon className="shrink-0 text-ui text-accent" />
      </Link>
      <span className="swd-pm-callout-tip" aria-hidden="true" />
    </section>
  );
}
