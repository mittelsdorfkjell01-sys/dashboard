import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "../../lib/maplibreWorker";
import "maplibre-gl/dist/maplibre-gl.css";
import { standardStyle } from "../locator/standardStyle";
import { useMapTheme } from "../../lib/mapTheme";

/** Close in on the spot (2026-12-18, a step closer in the second round):
 *  the shore line and the beach read clearly, so the bars show which way
 *  the wind meets the coast. 17 since 2026-12-20: the tile is only as large
 *  as the rose now, so it shows just the beach around the spot. 16 since
 *  2026-12-26 with the wider 3:2 tile: a step out, the bay around it;
 *  14.5 the same day (user: "noch ein ganzes Stück" further out). */
const ROSE_ZOOM = 14.5;

/**
 * The fixed map under the wind-and-waves rose: the Lage map's look, no
 * controls, no gestures, no markers — the rose draws the spot on top. Karte,
 * light or dark as the maps' own switch says (lib/mapTheme.ts).
 */
export default function RoseMapGround({ lat, lng }: { lat: number; lng: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const theme = useMapTheme();
  const themeRef = useRef(theme);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        style: standardStyle({ ground: "map", globe: false, depths: false }, themeRef.current),
        center: [lng, lat],
        zoom: ROSE_ZOOM,
        interactive: false,
        attributionControl: false,
        renderWorldCopies: false,
        fadeDuration: 0,
      });
    } catch (error) {
      // The rose still reads on the plain tile ground behind it.
      console.error("Rose map unavailable:", error);
      return;
    }
    mapRef.current = map;
    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, [lat, lng]);

  useEffect(() => {
    if (themeRef.current === theme) return;
    themeRef.current = theme;
    mapRef.current?.setStyle(standardStyle({ ground: "map", globe: false, depths: false }, theme), { diff: false });
  }, [theme]);

  // The map sits in its own positioned wrapper: maplibre-gl.css sets
  // `.maplibregl-map { position: relative }`, which beat `absolute inset-0`
  // on the container itself and left the map 0 px tall (invisible) until
  // 2026-12-18.
  return (
    <div aria-hidden className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
