import { useEffect, useMemo, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Spot } from "../lib/types";
import { visibleSpotMarks, type SpotMark } from "./spotLayers";
import { t } from "i18next";

/**
 * The spots on the map for keyboard and screen readers (2026-12-03). Since
 * the spots are drawn by MapLibre (spotLayers.ts) they are no buttons any
 * more; this list holds one button per mark the map shows — spots and
 * groups, in reading order — and does what a tap does. It is invisible until
 * one of its buttons has focus, then it floats as a small panel.
 * It only changes once the map has stopped rendering, never per frame.
 */
export default function SpotKeyList({
  map,
  spots,
  selectedId,
  originsMixed,
  onSpot,
  onCluster,
}: {
  /** The map, which draws the spot layers. */
  map: MapLibreMap;
  spots: Spot[];
  selectedId?: string;
  originsMixed: boolean;
  onSpot: (spot: Spot) => void;
  onCluster: (mark: Extract<SpotMark, { kind: "cluster" }>) => void;
}) {
  const byId = useMemo(() => new Map(spots.map((spot) => [spot.id, spot])), [spots]);
  const [marks, setMarks] = useState<SpotMark[]>([]);

  useEffect(() => {
    let signature = "";
    // Something the list shows may have changed (camera, tiles, style).
    let dirty = true;
    let timer = 0;
    let pendingSince = 0;
    const read = () => {
      pendingSince = 0;
      const next = visibleSpotMarks(map).slice(0, 80);
      const key = next.map((mark) => (mark.kind === "cluster" ? `c${mark.clusterId}` : mark.spotId)).join(",");
      // Settled once two reads agree; a changed list is read once more, as
      // freshly added symbols can still be placing.
      if (key === signature) { dirty = false; return; }
      signature = key;
      setMarks(next);
    };
    // Read once rendering has been quiet for a moment — not on "idle", which
    // can pass before freshly added symbols are placed, and never per frame.
    // Since stage 2 (2026-12-05) the wind particles repaint the map on every
    // frame, so it is never quiet there: then read at the latest 600 ms after
    // a change.
    const settle = () => {
      if (!dirty) return;
      const now = performance.now();
      if (!pendingSince) pendingSince = now;
      window.clearTimeout(timer);
      timer = window.setTimeout(read, Math.max(0, Math.min(250, pendingSince + 600 - now)));
    };
    const changed = () => { dirty = true; };
    read();
    map.on("render", settle);
    map.on("move", changed);
    map.on("data", changed);
    map.on("styledata", changed);
    return () => {
      window.clearTimeout(timer);
      map.off("render", settle);
      map.off("move", changed);
      map.off("data", changed);
      map.off("styledata", changed);
    };
  }, [map]);

  return (
    <div className="swd-pm-keylist" role="group" aria-label={t("map.onMap")}>
      {marks.map((mark) => {
        if (mark.kind === "cluster") {
          return (
            <button key={`c${mark.clusterId}`} type="button" className="swd-pm-keylist-item text-ui text-ink" onClick={() => onCluster(mark)}>
              {t("map.clusterZoom", { count: mark.count })}
            </button>
          );
        }
        const spot = byId.get(mark.spotId);
        if (!spot) return null;
        const community = originsMixed && spot.origin === "community";
        return (
          <button
            key={spot.id}
            type="button"
            className="swd-pm-keylist-item text-ui text-ink"
            aria-label={community ? t("map.byCommunity", { name: spot.name }) : spot.name}
            aria-pressed={spot.id === selectedId}
            onClick={() => onSpot(spot)}
          >
            {spot.name}
          </button>
        );
      })}
    </div>
  );
}
