import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type * as maplibregl from "maplibre-gl";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Spot } from "../lib/types";
import { hasSeafloor } from "../lib/mapTileSources";
import { seafloorDepthAt } from "../lib/seafloorProtocol";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import type { Selection } from "./mapHelpers";
import type { GroundView } from "./mapStyle";
import { spotMarkAt, type SpotMark } from "./spotLayers";

/**
 * A tap on /map (option 43, split out of PublicMap.tsx on 2026-12-29): on a
 * spot or a group it flies there, on the weather maps anywhere else it opens
 * that point's forecast, and with the depths on it says how deep the sea is.
 */
export function useMapTap(options: {
  map: MapLibreMap | null;
  mode: ExplorerMode;
  spots: Spot[];
  viewRef: MutableRefObject<GroundView>;
  depthsOn: boolean;
  selection: Selection | null;
  setSelection: Dispatch<SetStateAction<Selection | null>>;
  selectSpot: (spot: Spot) => void;
  zoomToCluster: (mark: Extract<SpotMark, { kind: "cluster" }>) => Promise<void>;
  placeOpen: boolean;
  dismissPlace: () => void;
  closeLayers: () => void;
}) {
  const { map, mode, spots, viewRef, depthsOn, selection, setSelection, selectSpot, zoomToCluster, placeOpen, dismissPlace, closeLayers } = options;
  const placeOpenRef = useRef(placeOpen);
  placeOpenRef.current = placeOpen;
  const closeLayersRef = useRef(closeLayers);
  closeLayersRef.current = closeLayers;

  // --- depth at a tap (2026-12-26): with the depths on, a tap on the sea says how deep
  const [depthTap, setDepthTap] = useState<{ lng: number; lat: number; depth: number } | null>(null);
  const depthPillRef = useRef<HTMLDivElement>(null);
  const depthAsk = useRef(0);
  const askDepth = useCallback((lng: number, lat: number) => {
    const ask = ++depthAsk.current;
    if (!viewRef.current.depths || !hasSeafloor(lng, lat)) { setDepthTap(null); return; }
    void seafloorDepthAt(lng, lat).then((depth) => {
      if (ask !== depthAsk.current) return;
      setDepthTap(depth === null ? null : { lng, lat, depth });
    }).catch(() => { if (ask === depthAsk.current) setDepthTap(null); });
  }, [viewRef]);
  useEffect(() => { if (!depthsOn) setDepthTap(null); }, [depthsOn]);
  useEffect(() => {
    if (!map || !depthTap) return;
    const place = () => {
      const pill = depthPillRef.current;
      if (!pill) return;
      const at = map.project([depthTap.lng, depthTap.lat]);
      pill.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
    };
    place();
    map.on("move", place);
    return () => { map.off("move", place); };
  }, [map, depthTap]);

  // --- tap on the map ------------------------------------------------------------
  useEffect(() => {
    if (!map) return;
    const onClick = (event: maplibregl.MapMouseEvent) => {
      closeLayersRef.current();
      setDepthTap(null);
      // An open place card closes first, as on the spot page's map.
      if (placeOpenRef.current) { dismissPlace(); return; }
      // A tap on a drawn spot or group (2026-12-03: layers, no buttons).
      const mark = spotMarkAt(map, event.point);
      if (mark?.kind === "cluster") { void zoomToCluster(mark); return; }
      const tapped = mark?.kind === "spot" ? spots.find((spot) => spot.id === mark.spotId) : undefined;
      if (tapped) { selectSpot(tapped); return; }
      askDepth(event.lngLat.lng, event.lngLat.lat);
      // Wind/Wellen (2026-11-21): a tap — finger or mouse — anywhere opens that
      // point's forecast in the time tile. On the Spots map it clears.
      if (mode !== "spots") setSelection({ kind: "point", lng: event.lngLat.lng, lat: event.lngLat.lat });
      else if (selection) setSelection(null);
    };
    map.on("click", onClick);
    // A pointer over a spot shows the hand, as the buttons did.
    let frame = 0;
    const onHover = (event: maplibregl.MapMouseEvent) => {
      if (frame || event.originalEvent.buttons) return;
      const point = event.point;
      frame = requestAnimationFrame(() => {
        frame = 0;
        map.getCanvasContainer().style.cursor = spotMarkAt(map, point) ? "pointer" : "";
      });
    };
    map.on("mousemove", onHover);
    return () => { map.off("click", onClick); map.off("mousemove", onHover); cancelAnimationFrame(frame); };
  }, [map, selection, setSelection, mode, spots, selectSpot, zoomToCluster, dismissPlace, askDepth]);

  return { depthTap, depthPillRef };
}
