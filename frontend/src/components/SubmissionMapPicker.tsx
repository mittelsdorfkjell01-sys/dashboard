import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "../lib/maplibreWorker";
import "maplibre-gl/dist/maplibre-gl.css";
import { groundStyle } from "../public-map/mapStyle";
import { tapPinHtml } from "../lib/mapMarks";
import { attachPinchZoom } from "../lib/mapPinchZoom";
import { t } from "i18next";

/**
 * "Spot vorschlagen": tap the map to place the spot. Since 2026-11-28 the
 * site's one map ground (Schiefer und Sand, public-map/mapStyle.ts) with the
 * shared tapped-place pin; before, a Leaflet map with Carto tiles and an
 * orange circle. `center` and `position` are [lat, lon].
 */
export default function SubmissionMapPicker({
  center, position, onPick,
}: {
  center: [number, number];
  position: [number, number] | null;
  onPick: (lat: number, lon: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const [centerLat, centerLon] = center;

  useEffect(() => {
    if (!containerRef.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current, style: groundStyle(), center: [centerLon, centerLat], zoom: 7,
        attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, touchPitch: false, scrollZoom: false,
      });
    } catch {
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    map.on("click", (event) => onPickRef.current(Number(event.lngLat.lat.toFixed(5)), Number(event.lngLat.lng.toFixed(5))));
    // The plain wheel scrolls the form; a trackpad pinch or Ctrl + wheel
    // zooms the map instead of the page (2026-12-06). Touch pinch is MapLibre's.
    const detachPinch = attachPinchZoom(containerRef.current, map);
    mapRef.current = map;
    return () => { detachPinch(); markerRef.current = null; map.remove(); mapRef.current = null; };
    // The map is created once; the centre is followed below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ center: [centerLon, centerLat], zoom: Math.max(map.getZoom(), 8), duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 600 });
  }, [centerLat, centerLon]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markerRef.current?.remove();
    markerRef.current = null;
    if (!position) return;
    const element = document.createElement("div");
    element.innerHTML = tapPinHtml();
    markerRef.current = new maplibregl.Marker({ element, anchor: "bottom" }).setLngLat([position[1], position[0]]).addTo(map);
  }, [position]);

  return (
    <div className="h-56 overflow-hidden rounded-card border border-line" aria-label={t("ui.pickPositionMap")}>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
