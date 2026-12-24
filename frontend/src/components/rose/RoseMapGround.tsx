import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "../../lib/maplibreWorker";
import "maplibre-gl/dist/maplibre-gl.css";
import { standardStyle } from "../locator/standardStyle";
import { useSiteTheme } from "../../lib/theme";

/** How far the map stands back from the spot. 14 since 2026-12-24 (user
 *  decision, after zoom 17 showed only water and sand): the whole bay is in
 *  the picture, so the strip says where the spot lies on the coast and which
 *  way the wind meets it. */
const ROSE_ZOOM = 14;

/**
 * The fixed map under the wind-and-waves rose: the Lage map's look, no
 * controls, no gestures, no markers — the rose draws the spot on top. It
 * follows the site theme like every other map ground.
 */
export default function RoseMapGround({ lat, lng }: { lat: number; lng: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const theme = useSiteTheme();
  const themeRef = useRef(theme);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        style: standardStyle({ ground: "map", globe: false }, themeRef.current),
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
    mapRef.current?.setStyle(standardStyle({ ground: "map", globe: false }, theme), { diff: false });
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
