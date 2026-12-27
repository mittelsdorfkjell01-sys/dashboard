import { useLayoutEffect, useRef } from "react";
import { Link } from "react-router-dom";
import type { Map as MapLibreMap } from "maplibre-gl";
import { t } from "i18next";
import SpotImage from "../components/SpotImage";
import { ChevronRightIcon, EditorialMarkIcon } from "../lib/icons";
import type { Spot } from "../lib/types";
import { isHidden } from "./mapStyle";

/** Card width, and how close it may come to the map's sides. */
const WIDTH = 280;
const EDGE = 12;

/**
 * The tapped spot's card, pinned to the spot itself (2026-12-25, variant 1
 * "Sprechblase mit Foto"; before, a bar at the bottom of the map): photo,
 * name and region in one row above the spot, its tip on the spot's disc.
 * The whole card leads to the spot. It follows the camera frame by frame,
 * slides sideways to stay inside the map near an edge while the tip stays on
 * the spot, and steps aside when the spot is behind the globe.
 *
 * Placed straight from the map's own "move" (2026-12-27, "die Kachel ruckelt
 * beim Ranzoomen"): written to the DOM in the frame the map draws, not one
 * React render later, so the card no longer trails the spot by a frame and
 * flickers sideways while the camera zooms in. Positions snap to device
 * pixels, not whole CSS pixels.
 */
export default function SpotCallout({ map, spot, editorial, meta, href }: {
  map: MapLibreMap;
  spot: Spot;
  editorial: boolean;
  meta: string;
  href: string;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const cardRef = useRef<HTMLAnchorElement>(null);
  const lat = spot.coords?.[0];
  const lng = spot.coords?.[1];
  useLayoutEffect(() => {
    if (lat == null || lng == null) return;
    const snap = (value: number) => {
      const ratio = window.devicePixelRatio || 1;
      return Math.round(value * ratio) / ratio;
    };
    const place = () => {
      const section = sectionRef.current;
      const card = cardRef.current;
      if (!section || !card) return;
      const hidden = isHidden(map, lng, lat);
      section.style.visibility = hidden ? "hidden" : "";
      if (hidden) return;
      const point = map.project([lng, lat]);
      const width = map.getCanvas().clientWidth;
      const half = Math.min(WIDTH, width - 2 * EDGE) / 2;
      // The card's centre, kept inside the map; the tip keeps to the spot.
      const centre = Math.min(Math.max(point.x, half + EDGE), width - half - EDGE);
      const x = snap(point.x);
      section.style.transform = `translate(${x}px, ${snap(point.y)}px)`;
      card.style.marginLeft = `${snap(centre) - x}px`;
    };
    place();
    map.on("move", place);
    map.on("resize", place);
    return () => {
      map.off("move", place);
      map.off("resize", place);
    };
  }, [map, lat, lng]);
  if (lat == null || lng == null) return null;
  return (
    <section ref={sectionRef} key={spot.id} aria-label={spot.name} className="swd-pm-callout">
      <Link
        ref={cardRef}
        to={href}
        className="swd-pm-callout-card"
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
