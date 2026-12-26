import { useEffect, useMemo, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { getSpotsLive, type LiveConditionsRead } from "../lib/api";
import type { Spot } from "../lib/types";
import { liveTones } from "./spotTones";

/** The endpoint's cap per request. */
const PER_REQUEST = 20;
/** Spots asked for per camera stop, nearest the centre first. */
const PER_STOP = 40;
/** A reading older than this is asked for again. */
const FRESH_MS = 30 * 60_000;

/**
 * The spot colours from the point forecasts while the map's field is not
 * public (user decision 2026-12-26): at each camera stop the spots in view
 * that have no fresh reading yet, nearest the centre first, in batches of 20
 * from `/spots/live` (cached on the server per spot, as on the landing).
 */
export function useLiveTones(map: MapLibreMap | null, spots: readonly Spot[], product: "wind" | "waves", enabled: boolean) {
  const [readings, setReadings] = useState<ReadonlyMap<string, LiveConditionsRead>>(new Map());
  const askedRef = useRef(new Map<string, number>());

  useEffect(() => {
    if (!map || !enabled) return;
    let alive = true;
    const load = () => {
      const bounds = map.getBounds();
      const center = map.getCenter();
      const now = Date.now();
      const wanted = spots
        .filter((spot) => spot.coords && bounds.contains([spot.coords[1], spot.coords[0]]))
        .filter((spot) => now - (askedRef.current.get(spot.id) ?? 0) > FRESH_MS)
        .sort((a, b) => distance(a, center.lng, center.lat) - distance(b, center.lng, center.lat))
        .slice(0, PER_STOP);
      for (let index = 0; index < wanted.length; index += PER_REQUEST) {
        const ids = wanted.slice(index, index + PER_REQUEST).map((spot) => spot.id);
        for (const id of ids) askedRef.current.set(id, now);
        getSpotsLive(ids)
          .then((items) => {
            if (!alive || !items.length) return;
            setReadings((current) => {
              const next = new Map(current);
              for (const item of items) next.set(item.spot_id, item);
              return next;
            });
          })
          .catch(() => { for (const id of ids) askedRef.current.delete(id); });
      }
    };
    load();
    map.on("moveend", load);
    return () => { alive = false; map.off("moveend", load); };
  }, [enabled, map, spots]);

  return useMemo(() => liveTones(readings.values(), product), [readings, product]);
}

function distance(spot: Spot, lon: number, lat: number) {
  const [spotLat, spotLon] = spot.coords!;
  return (spotLat - lat) ** 2 + ((spotLon - lon) * Math.cos((lat * Math.PI) / 180)) ** 2;
}
