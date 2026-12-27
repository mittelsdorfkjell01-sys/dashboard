import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MapLibreMap } from "maplibre-gl";
import { getMapPois, type MapPoi } from "../lib/api";
import type { Spot } from "../lib/types";
import { POI_LOAD_ZOOM } from "../components/locator/poiMeta";
import { layoutPois, type Box, type PoiPlacement } from "../components/locator/poiLayout";
import { poiElement } from "../components/locator/poiElement";
import "../components/locator/poi.css";
import { createPoiFocus } from "../components/locator/poiFocus";
import { useDesktopViewport } from "../lib/useAutoHideHeader";

/** Spots whose places one camera stop asks for, nearest the centre first. */
const SPOTS_PER_STOP = 3;
/** The radius the spot page asks for too, so both share the server's cache. */
const RADIUS_M = 3_000;
/** Room the spot dots keep free of place pins. */
const DOT_BOX = 24;

type Entry = { marker: maplibregl.Marker; element: HTMLButtonElement; poi: MapPoi; shown: boolean };

/**
 * "Orte" on /map (2026-12-26): the places of the spot page — parking, cafés,
 * restaurants, bars, surf schools, campsites — around the spots in view, from
 * the zoom the spot page shows them at. Each spot's places are fetched once
 * with the spot page's own request, so the server's cache serves both and
 * the map adds no new load on OpenStreetMap's Overpass.
 */
export function useMapPlaces(map: MapLibreMap | null, spots: readonly Spot[], enabled: boolean, onPick: () => void) {
  const [loaded, setLoaded] = useState<ReadonlyMap<string, MapPoi[]>>(new Map());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rowIds, setRowIds] = useState<string[]>([]);
  const requestedRef = useRef(new Set<string>());
  const markersRef = useRef(new Map<string, Entry>());
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  // The chosen place glides to the middle (2026-12-26); a desktop zooms in
  // half a step on the first tap and back out on a tap into nothing.
  const desktop = useDesktopViewport();
  const desktopRef = useRef(desktop);
  desktopRef.current = desktop;
  const focusRef = useRef<ReturnType<typeof createPoiFocus> | null>(null);
  focusRef.current ??= createPoiFocus();
  const rowIdsRef = useRef<string[]>([]);
  rowIdsRef.current = rowIds;

  const items = useMemo(() => {
    const byId = new Map<string, MapPoi>();
    for (const list of loaded.values()) for (const poi of list) if (!byId.has(poi.id)) byId.set(poi.id, poi);
    return [...byId.values()];
  }, [loaded]);

  const points = useMemo(
    () => spots.flatMap((spot) => (spot.coords ? [{ id: spot.id, coords: spot.coords }] : [])),
    [spots],
  );
  const spotsInView = useCallback((target: MapLibreMap) => {
    const bounds = target.getBounds();
    return points.filter((spot) => bounds.contains([spot.coords[1], spot.coords[0]]));
  }, [points]);

  // Ask for the places of the nearest spots in view at each camera stop.
  useEffect(() => {
    if (!map || !enabled) return;
    let alive = true;
    const controllers: AbortController[] = [];
    const load = () => {
      if (map.getZoom() < POI_LOAD_ZOOM) return;
      const center = map.getCenter();
      const near = spotsInView(map)
        .filter((spot) => !requestedRef.current.has(spot.id))
        .sort((a, b) => center.distanceTo(new maplibregl.LngLat(a.coords[1], a.coords[0])) - center.distanceTo(new maplibregl.LngLat(b.coords[1], b.coords[0])))
        .slice(0, SPOTS_PER_STOP);
      for (const spot of near) {
        requestedRef.current.add(spot.id);
        const controller = new AbortController();
        controllers.push(controller);
        getMapPois(spot.coords[0], spot.coords[1], RADIUS_M, controller.signal)
          .then((result) => { if (alive) setLoaded((current) => new Map(current).set(spot.id, result.items)); })
          .catch((error) => {
            requestedRef.current.delete(spot.id);
            if (!controller.signal.aborted) console.warn("Unable to load places near a spot:", error);
          });
      }
    };
    load();
    map.on("moveend", load);
    return () => {
      alive = false;
      map.off("moveend", load);
      for (const controller of controllers) controller.abort();
    };
  }, [enabled, map, spotsInView]);

  const relayout = useCallback(() => {
    if (!map) return;
    const entries = [...markersRef.current.values()];
    const on = enabled && map.getZoom() >= POI_LOAD_ZOOM;
    const canvas = map.getCanvas();
    const reserved: Box[] = on
      ? spotsInView(map).map((spot) => {
        const point = map.project([spot.coords[1], spot.coords[0]]);
        return { left: point.x - DOT_BOX / 2, right: point.x + DOT_BOX / 2, top: point.y - DOT_BOX / 2, bottom: point.y + DOT_BOX / 2 };
      })
      : [];
    const placements = on
      ? layoutPois(
        entries.map(({ poi }) => {
          const point = map.project([poi.lon, poi.lat]);
          return { id: poi.id, category: poi.category, name: poi.name, distance: poi.distance_m, x: point.x, y: point.y };
        }),
        { zoom: map.getZoom(), width: canvas.clientWidth, height: canvas.clientHeight, selectedId: selectedRef.current, reserved },
      )
      : new Map<string, PoiPlacement>();
    for (const entry of entries) {
      const placement = placements.get(entry.poi.id);
      const visible = Boolean(placement?.visible);
      if (entry.shown !== visible) {
        entry.shown = visible;
        entry.element.hidden = !visible;
        if (visible) {
          entry.marker.addTo(map);
          entry.element.classList.add("is-entering");
        } else {
          entry.marker.remove();
        }
      }
      const label = Boolean(placement?.label);
      if (entry.element.classList.contains("has-label") !== label) entry.element.classList.toggle("has-label", label);
      const selected = entry.poi.id === selectedRef.current ? "true" : "false";
      if (entry.element.dataset.selected !== selected) entry.element.dataset.selected = selected;
    }
  }, [enabled, map, spotsInView]);
  const relayoutRef = useRef(relayout);
  relayoutRef.current = relayout;

  const pick = useCallback((id: string) => {
    const shown = [...markersRef.current.values()].filter((entry) => entry.shown || entry.poi.id === id).map((entry) => entry.poi);
    setRowIds((current) => (current.includes(id) ? current : shown.sort((a, b) => a.distance_m - b.distance_m).map((poi) => poi.id)));
    setSelectedId(id);
    onPickRef.current();
    const poi = markersRef.current.get(id)?.poi;
    if (map && poi) focusRef.current!.focus(map, [poi.lon, poi.lat], { zoomIn: true, desktop: desktopRef.current });
  }, [map]);
  const pickRef = useRef(pick);
  pickRef.current = pick;

  // One marker per place; only the placed ones are attached to the map.
  useEffect(() => {
    if (!map) return;
    const markers = markersRef.current;
    for (const poi of items) {
      if (markers.has(poi.id)) continue;
      const element = poiElement(poi);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        pickRef.current(poi.id);
      });
      // A mouse over a pin of the open row brings its card to the middle.
      element.addEventListener("pointerenter", (event) => {
        const open = selectedRef.current;
        // Not while the map glides: pins sliding under a resting cursor
        // would steal the choice just made.
        if (event.pointerType === "mouse" && !map.isMoving() && open && open !== poi.id && rowIdsRef.current.includes(poi.id)) setSelectedId(poi.id);
      });
      element.addEventListener("animationend", () => element.classList.remove("is-entering"));
      const marker = new maplibregl.Marker({ element, anchor: "center", subpixelPositioning: true }).setLngLat([poi.lon, poi.lat]);
      markers.set(poi.id, { marker, element, poi, shown: false });
    }
    relayoutRef.current();
  }, [items, map]);

  useEffect(() => () => {
    for (const { marker } of markersRef.current.values()) marker.remove();
    markersRef.current.clear();
  }, [map]);

  useEffect(() => {
    if (!map) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; relayoutRef.current(); });
    };
    map.on("move", schedule);
    map.on("resize", schedule);
    schedule();
    return () => {
      map.off("move", schedule);
      map.off("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [map, relayout]);

  useEffect(() => {
    if (!enabled) setSelectedId(null);
  }, [enabled]);
  useEffect(() => { if (!selectedId) focusRef.current!.reset(); }, [selectedId]);
  useEffect(() => { relayoutRef.current(); }, [selectedId]);

  /** Closed for another reason (a spot was tapped): the zoom stays. */
  const clear = useCallback(() => setSelectedId(null), []);
  /** Closed by a tap into nothing: back out to the zoom before the first tap. */
  const dismiss = useCallback(() => {
    focusRef.current!.release(map);
    setSelectedId(null);
  }, [map]);
  const select = useCallback((id: string) => {
    setSelectedId(id);
    const poi = markersRef.current.get(id)?.poi;
    if (map && poi) focusRef.current!.focus(map, [poi.lon, poi.lat], { zoomIn: false, desktop: desktopRef.current });
  }, [map]);
  const selected = selectedId ? items.find((poi) => poi.id === selectedId) ?? null : null;
  const row = useMemo(
    () => rowIds.map((id) => items.find((poi) => poi.id === id)).filter((poi): poi is MapPoi => Boolean(poi)),
    [items, rowIds],
  );
  return { selected, row, select, clear, dismiss };
}
