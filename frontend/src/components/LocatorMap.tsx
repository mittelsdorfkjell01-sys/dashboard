import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import * as maplibregl from "maplibre-gl";
import "../lib/maplibreWorker";
import "../lib/imageryProtocol";
import { followImageryZoom, type ImageryZoom } from "../lib/imageryZoom";
import type { Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "../map.css";
import "./locator/poi.css";
import { directionsUrl, haversineKm, mapLinkProps, placeUrl } from "../lib/mapLinks";
import { CloseIcon } from "../lib/icons";
import LeafletAttributionDisclosure from "./LeafletAttributionDisclosure";
import { SPOT_DOT_SIZE } from "../lib/spotPin";
import { selectedSpotHtml } from "../lib/mapMarks";
import { useSpotOriginsMixed } from "../context/SpotOriginContext";
import { useOptionalUnits } from "../context/PrefsContext";
import { getMapPois, type MapPoi, type SpotOrigin } from "../lib/api";
import { formatDistance } from "../lib/units";
import { useMapLocation } from "../lib/useMapLocation";
import { POI_LOAD_ZOOM } from "./locator/poiMeta";
import { poiElement } from "./locator/poiElement";
import { layoutPois, type Box } from "./locator/poiLayout";
import { createPoiFocus } from "./locator/poiFocus";
import { zoomStraight } from "../lib/straightZoom";
import { swapGround } from "../lib/groundSwap";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { LocationSheet, PickSheet, PoiCarousel, RouteRows, SpotSheet, type LocateStatus } from "./locator/LocatorSheets";
import { getMapRoute, type MapRouteResponse } from "../lib/api";
import { groundPrefix, setGround, skyFor, standardStyle, terrainSourceFor, type MapGround, type MapView } from "./locator/standardStyle";
import { attachHouses } from "../lib/buildings/houses3d";
import { isSoftwareRendered, MAX_PITCH, syncTerrain, terrainExaggeration, tiltWithMiddleButton } from "../public-map/mapStyle";
import { withGround } from "../lib/mapLook";
import { hasSeafloor } from "../lib/mapTileSources";
import { t } from "i18next";
import { attachPinchZoom } from "../lib/mapPinchZoom";
import { setMapTheme, useMapTheme } from "../lib/mapTheme";
import { ALL_LEVELS, warmCoarserTiles } from "../public-map/tileWarmup";
import { allowsPrefetch } from "../lib/mapPrefetch";
import { FLOOR_DEPTH, FLOOR_OVERVIEW } from "../lib/mapFloor";
import MapIsland, { IslandButton, IslandSwitch, LocateGlyph, RouteGlyph } from "./map/MapIsland";

/** Exactly where parking, cafés, restaurants, campsites and surf schools
 *  start to show, all at once — the widest view that still has them
 *  (2026-12-14: 14, the places' own threshold; 2026-12-12: 15; before 12,
 *  where the rider saw only the coast). Tied to the threshold so the two
 *  cannot drift apart. */
const INITIAL_ZOOM = POI_LOAD_ZOOM;
const MAX_ZOOM = 18.5;
const ZOOM_STEP = 0.75;

/** The ground menu, as on /map: Gelände, Karte or Satellit (2026-12-25),
 *  plus the globe and the dark map under Ebenen. */
const GROUNDS: { id: MapGround; label: () => string }[] = [
  { id: "terrain", label: () => t("locator.ground.terrain") },
  { id: "map", label: () => t("locator.ground.map") },
  { id: "satellite", label: () => t("locator.ground.satellite") },
];
// Meeresboden (2026-12-26) is a switch under Ebenen here, not a fourth
// segment: on a phone four segments pushed the island's buttons off screen.
const GLOBE_ZOOM = 1.6;
/** How close a tap on the spot flies in. */
const SPOT_TAP_ZOOM = 15;

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const MORPH_MS = 460;
const MORPH_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Keeps the map's canvas the size of its box while the box morphs. */
function followMorph(animation: Animation, map: MapLibreMap | null) {
  if (!map) return;
  const step = () => {
    map.resize();
    if (animation.playState === "running") requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

type Sheet =
  | { kind: "poi"; id: string }
  | { kind: "spot" }
  | { kind: "location" }
  | null;

/** Handlers switched by the click-to-activate flow. Rotation and pitch stay
 *  off: a north-up map needs no compass. */
function setInteractive(map: MapLibreMap, on: boolean) {
  for (const handler of [map.dragPan, map.scrollZoom, map.boxZoom, map.doubleClickZoom, map.keyboard, map.touchZoomRotate]) {
    if (on) handler.enable();
    else handler.disable();
  }
  map.touchZoomRotate.disableRotation();
}


/**
 * "Lage" — the spot's map, modelled on Apple Maps' standard map: a soft
 * vector ground, small round category icons that appear as you zoom in and
 * never crowd each other, a card for whatever you tap, your own position, and
 * a route hand-off to the rider's maps app. The controls are the map island
 * (2026-12-20), shown on the full-screen map only.
 *
 * A tap or click on the card opens it full-screen on every screen, as a morph
 * from the card (2026-12-20; until then desktops unlocked the card inline).
 * Page scroll is never hijacked by the card.
 */
export default function LocatorMap({
  coords,
  origin,
  sports,
  name = "Spot",
  timeZone,
}: {
  coords: [number, number];
  /** Herkunft des Spots — variiert nur die Füllung des Pins. */
  origin?: SpotOrigin;
  /** The spot's sports; the first picks the glyph in its pin. */
  sports?: readonly string[] | null;
  name?: string;
  /** IANA-Zeitzone des Spots — für „Geöffnet/Geschlossen“ in der Ortskachel. */
  timeZone?: string | null;
}) {
  const [lat, lng] = coords;
  const originsMixed = useSpotOriginsMixed();
  const units = useOptionalUnits();
  // Luftbild first (2026-12-12): the rider sees the beach, the car park and
  // the water as they are; Karte stays one tap away in the layer menu.
  const [view, setView] = useState<MapView>({ ground: "satellite", globe: false, depths: false });
  const viewRef = useRef<MapView>(view);
  const terrainRef = useRef<(() => void) | null>(null);
  const housesRef = useRef<ReturnType<typeof attachHouses> | null>(null);
  /** The ground Meeresboden returns to when switched off. */
  const landGroundRef = useRef<MapGround>(view.ground);
  if (view.ground !== "seafloor") landGroundRef.current = view.ground;
  /** The depth layers have data at this spot (Europe only, 2026-12-26). */
  const seafloorHere = hasSeafloor(lng, lat);
  // The map's own light or dark (2026-12-25): light unless "Karte dunkel".
  const theme = useMapTheme();
  const themeRef = useRef(theme);
  const [layersOpen, setLayersOpen] = useState(false);
  const { location, save: saveLocation, syncError } = useMapLocation();

  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const activationButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const poiMarkersRef = useRef(new Map<string, { marker: maplibregl.Marker; element: HTMLButtonElement; poi: MapPoi; shown: boolean }>());
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const poiAbortRef = useRef<AbortController | null>(null);
  const poiRequestedRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  const relayoutRef = useRef<() => void>(() => {});
  const tileErrorRef = useRef(false);
  const imageryZoomRef = useRef<ImageryZoom | null>(null);

  const [active, setActive] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  /** Tapped to use or opened full-screen: zooming out is warmed all the way. */
  const engagedRef = useRef(false);
  engagedRef.current = active || fullscreen;
  /** The map stands full-screen: the island fades in only then (Morph). */
  const [settled, setSettled] = useState(false);
  const [poisShown, setPoisShown] = useState(true);
  const placeholderRef = useRef<HTMLDivElement>(null);
  const morphFromRef = useRef<DOMRect | null>(null);
  const [ready, setReady] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [tilesLoading, setTilesLoading] = useState(false);
  const [showLoadingNotice, setShowLoadingNotice] = useState(false);
  const [tilesIncomplete, setTilesIncomplete] = useState(false);
  const [poiItems, setPoiItems] = useState<MapPoi[]>([]);
  const [poiZoom, setPoiZoom] = useState(false);
  const [poiStatus, setPoiStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [rowIds, setRowIds] = useState<string[]>([]);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [picking, setPicking] = useState(false);
  const [locateStatus, setLocateStatus] = useState<LocateStatus>("idle");

  const canLocate = typeof navigator !== "undefined" && "geolocation" in navigator
    && (typeof window === "undefined" || window.isSecureContext !== false);
  const userCoords = useMemo<[number, number] | null>(
    () => (location ? [location.lat, location.lon] : null),
    [location],
  );
  const distanceToSpot = userCoords ? formatDistance(haversineKm(userCoords, coords), units.distance) : null;
  const spotRoute = directionsUrl(coords, userCoords);

  // Car, bike and on-foot travel to the spot from the rider's start, asked
  // only once a sheet that shows it is open (2026-11-28).
  const [route, setRoute] = useState<MapRouteResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const routeKey = userCoords ? `${userCoords[0].toFixed(3)},${userCoords[1].toFixed(3)}` : null;
  const wantsRoute = sheet?.kind === "spot" || sheet?.kind === "location";
  useEffect(() => {
    setRoute(null);
    if (!routeKey || !wantsRoute) return;
    const [fromLat, fromLon] = routeKey.split(",").map(Number);
    const controller = new AbortController();
    setRouteLoading(true);
    getMapRoute([fromLat, fromLon], [lat, lng], controller.signal)
      .then((answer) => { if (!controller.signal.aborted) setRoute(answer); })
      .catch(() => { if (!controller.signal.aborted) setRoute(null); })
      .finally(() => { if (!controller.signal.aborted) setRouteLoading(false); });
    return () => controller.abort();
  }, [routeKey, wantsRoute, lat, lng]);
  const routeRows = (
    <RouteRows
      route={route}
      loading={routeLoading}
      hrefFor={(mode) => directionsUrl(coords, userCoords, mode)}
      unit={units.distance}
      hasStart={Boolean(userCoords)}
    />
  );
  const selectedPoi = sheet?.kind === "poi" ? poiItems.find((poi) => poi.id === sheet.id) ?? null : null;
  selectedIdRef.current = selectedPoi?.id ?? null;
  const rowPois = useMemo(
    () => rowIds.map((id) => poiItems.find((poi) => poi.id === id)).filter((poi): poi is MapPoi => Boolean(poi)),
    [poiItems, rowIds],
  );

  // The chosen place glides to the middle of the map (2026-12-26); on a
  // desktop the first tap zooms in half a step, a second tap on its pin as
  // far as the map goes (2026-12-27), a tap into nothing back out. The row
  // only moves on a tap — a mouse over a pin no longer picks (2026-12-27).
  const desktop = useDesktopViewport();
  const desktopRef = useRef(desktop);
  desktopRef.current = desktop;
  const poiFocusRef = useRef<ReturnType<typeof createPoiFocus> | null>(null);
  poiFocusRef.current ??= createPoiFocus();
  const poiFocus = poiFocusRef.current;
  const revealPoi = useCallback((poi: MapPoi, zoomIn: boolean) => {
    const map = mapRef.current;
    if (map) poiFocus.focus(map, { id: poi.id, lngLat: [poi.lon, poi.lat] }, { zoomIn, desktop: desktopRef.current });
  }, [poiFocus]);

  // A pin tap opens the row with the places on screen, nearest the spot first;
  // the row keeps its order while it is open, so cards never jump.
  const selectFromPin = useCallback((id: string) => {
    const shown = [...poiMarkersRef.current.values()].filter((entry) => entry.shown || entry.poi.id === id).map((entry) => entry.poi);
    setRowIds((current) => (current.includes(id) ? current : shown.sort((a, b) => a.distance_m - b.distance_m).map((poi) => poi.id)));
    setSheet({ kind: "poi", id });
    const poi = poiItems.find((item) => item.id === id);
    if (poi) revealPoi(poi, true);
  }, [poiItems, revealPoi]);
  const selectFromPinRef = useRef(selectFromPin);
  selectFromPinRef.current = selectFromPin;

  const selectFromRow = useCallback((id: string) => {
    setSheet({ kind: "poi", id });
    const poi = poiItems.find((item) => item.id === id);
    if (poi) revealPoi(poi, false);
  }, [poiItems, revealPoi]);
  useEffect(() => {
    if (sheet?.kind !== "poi") {
      setRowIds((current) => (current.length ? [] : current));
      poiFocus.reset();
    }
  }, [sheet, poiFocus]);
  /** The row closed by a tap into nothing or Escape: zoom back out first. */
  const closeSheet = useCallback(() => {
    if (sheet?.kind === "poi") poiFocus.release(mapRef.current);
    setSheet(null);
  }, [sheet, poiFocus]);

  const loadPois = useCallback(async () => {
    if (poiRequestedRef.current) return;
    poiRequestedRef.current = true;
    poiAbortRef.current?.abort();
    const controller = new AbortController();
    poiAbortRef.current = controller;
    setPoiStatus("loading");
    try {
      const result = await getMapPois(lat, lng, 3_000, controller.signal);
      setPoiItems(result.items);
      setPoiStatus("ready");
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn("Unable to load nearby OpenStreetMap POIs:", error);
      setPoiStatus("error");
    }
  }, [lat, lng]);

  useEffect(() => {
    if (!tilesLoading) {
      setShowLoadingNotice(false);
      return;
    }
    const timer = window.setTimeout(() => setShowLoadingNotice(true), 250);
    return () => window.clearTimeout(timer);
  }, [tilesLoading]);

  useEffect(() => {
    poiAbortRef.current?.abort();
    poiRequestedRef.current = false;
    setPoiItems([]);
    setPoiStatus("idle");
    setSheet(null);
  }, [lat, lng]);

  // --- The map itself -------------------------------------------------------
  // A theme switch restyles the ground; markers are DOM and stay put.
  useEffect(() => {
    if (themeRef.current === theme) return;
    themeRef.current = theme;
    mapRef.current?.setStyle(standardStyle(viewRef.current, theme), { diff: false });
  }, [theme]);

  useEffect(() => {
    const container = containerRef.current;
    const root = rootRef.current;
    if (!container || !root || mapRef.current) return;
    let map: MapLibreMap;
    try {
      map = new maplibregl.Map({
        container,
        style: standardStyle(viewRef.current, themeRef.current),
        center: [lng, lat],
        zoom: INITIAL_ZOOM,
        minZoom: 2,
        maxZoom: MAX_ZOOM,
        attributionControl: false,
        // Tilting (2026-12-26): right-click or wheel-press and drag, never
        // turning; a phone keeps two fingers for zooming inside the page.
        dragRotate: true,
        pitchWithRotate: true,
        maxPitch: MAX_PITCH,
        touchPitch: false,
        renderWorldCopies: false,
        fadeDuration: 160,
        locale: { "Map.Title": t("locator.ground.map") },
      });
    } catch (error) {
      console.error("Unable to initialise locator map:", error);
      setUnavailable(true);
      return;
    }
    mapRef.current = map;
    (map.dragRotate as unknown as { _mouseRotate?: { disable(): void } })._mouseRotate?.disable();
    map.keyboard.disableRotation();
    map.touchZoomRotate.disableRotation();
    const stopMiddleTilt = tiltWithMiddleButton(map);
    // Tilted, the ground stands on its heights (the seafloor's, 2×, on Meeresboden).
    const keepTerrain = () => syncTerrain(map, map.getPitch() > 0.5, isSoftwareRendered(map), terrainExaggeration(viewRef.current.ground), terrainSourceFor(viewRef.current.ground));
    map.on("style.load", keepTerrain);
    map.on("pitchend", keepTerrain);
    map.on("pitch", () => { if (map.getPitch() > 0.5 && !map.getTerrain()) keepTerrain(); });
    terrainRef.current = keepTerrain;
    map.once("remove", stopMiddleTilt);
    setInteractive(map, false);
    // Satellit zooms only as deep as Esri has pictures at the spot.
    const imageryZoom = followImageryZoom(map, { maxZoom: MAX_ZOOM, active: () => viewRef.current.ground === "satellite" });
    imageryZoomRef.current = imageryZoom;
    // 3D houses in Gelände and Meeresboden from zoom 15 (2026-12-27, docs/buildings-3d.md).
    const houses = attachHouses(map, {
      wanted: () => !viewRef.current.globe && (viewRef.current.ground === "terrain" || viewRef.current.ground === "seafloor"),
      flatLayer: () => `${groundPrefix(viewRef.current.ground)}:building`,
      beforeLayer: () => `${groundPrefix(viewRef.current.ground)}:boundary`,
    });
    housesRef.current = houses;
    const startedAt = performance.now();
    tileErrorRef.current = false;
    let errorTimer = 0;
    let readyReported = false;
    let tileRequests = 0;

    const updateZoomDataset = () => {
      root.dataset.currentZoom = map.getZoom().toFixed(3);
      setPoiZoom(map.getZoom() >= POI_LOAD_ZOOM);
    };
    map.on("dataloading", (event) => {
      if ((event as { sourceId?: string }).sourceId !== "base") return;
      if (!readyReported) tileRequests += 1;
      setTilesLoading(true);
    });
    map.on("error", (event) => {
      if ((event as { sourceId?: string }).sourceId !== "base") {
        console.warn("Locator map error:", event.error);
        return;
      }
      tileErrorRef.current = true;
      // A failed vector tile can keep MapLibre from ever going idle, so the
      // gap is reported shortly after the last error instead.
      window.clearTimeout(errorTimer);
      errorTimer = window.setTimeout(() => {
        setTilesLoading(false);
        setTilesIncomplete(true);
      }, 600);
    });
    // A new view asks for new tiles, so an old gap no longer counts. A mere
    // resize (layout settling around the map) keeps the view and its gap.
    map.on("movestart", (event) => {
      if ((event as { fromResize?: boolean }).fromResize) return;
      tileErrorRef.current = false;
    });
    map.on("idle", () => {
      window.clearTimeout(errorTimer);
      setTilesLoading(false);
      setTilesIncomplete(tileErrorRef.current);
      if (!readyReported && !tileErrorRef.current) {
        readyReported = true;
        root.dataset.visibleReadyMs = String(Math.round((performance.now() - startedAt) * 10) / 10);
        root.dataset.visibleTileRequests = String(tileRequests);
        root.dispatchEvent(new CustomEvent("swd:locator-ready", { bubbles: true }));
      }
    });
    map.on("zoom", updateZoomDataset);
    // Placement depends on the zoom only: a pure pan moves every pin by the
    // same offset, so it is laid out once the pan ends instead of on every
    // frame (2026-12-12 — re-laying out 100+ pins per frame made panning
    // stutter and pins blink in and out).
    let layoutFrame = 0;
    let laidOutZoom = Number.NaN;
    const scheduleLayout = () => {
      if (layoutFrame) return;
      layoutFrame = requestAnimationFrame(() => {
        layoutFrame = 0;
        laidOutZoom = map.getZoom();
        relayoutRef.current();
      });
    };
    map.on("zoom", () => { if (Math.abs(map.getZoom() - laidOutZoom) > 0.02) scheduleLayout(); });
    map.on("moveend", scheduleLayout);
    map.on("resize", scheduleLayout);
    updateZoomDataset();

    const spotElement = document.createElement("button");
    spotElement.type = "button";
    spotElement.className = "swd-locator-spot";
    spotElement.setAttribute("aria-label", t("locator.spotLabel", { name }));
    // The page's own spot is the chosen spot: the slate disc with its sport
    // glyph, as on /map (2026-11-28).
    spotElement.innerHTML = selectedSpotHtml(sports);
    spotElement.addEventListener("click", (event) => {
      event.stopPropagation();
      setSheet({ kind: "spot" });
      // A tap on the spot always zooms in to it, as a real zoom (2026-11-28),
      // straight and calm (2026-12-27).
      zoomStraight(map, [lng, lat], Math.max(map.getZoom(), SPOT_TAP_ZOOM));
    });
    new maplibregl.Marker({ element: spotElement, anchor: "center", subpixelPositioning: true }).setLngLat([lng, lat]).addTo(map);

    const poiMarkers = poiMarkersRef.current;
    const resizeObserver = new ResizeObserver(() => map.resize({ fromResize: true }));
    resizeObserver.observe(container);
    map.once("load", () => setReady(true));
    // Coarser tiles are fetched ahead while the map idles, so zooming out
    // finds the relief already there (2026-12-21); sea and deep water come
    // with the floor (lib/mapFloor.ts). Only once the map is in use — tapped
    // or full-screen — not on every spot visit, where most never zoom.
    const reach = (levels: number) => () => (engagedRef.current ? levels : 0);
    const stopWarming = warmCoarserTiles(map, [
      { id: "relief", levels: reach(ALL_LEVELS), budget: 300 },
      { id: "base", levels: reach(4), budget: 80 },
      { id: "depth", levels: reach(4), budget: 80 },
      { id: FLOOR_DEPTH, levels: reach(ALL_LEVELS), budget: 100 },
      { id: FLOOR_OVERVIEW, levels: reach(ALL_LEVELS), budget: 100 },
      { id: "imagery", levels: reach(3) },
    ], allowsPrefetch);

    return () => {
      stopWarming();
      window.clearTimeout(errorTimer);
      cancelAnimationFrame(layoutFrame);
      resizeObserver.disconnect();
      poiMarkers.clear();
      userMarkerRef.current = null;
      imageryZoom.dispose();
      imageryZoomRef.current = null;
      houses.remove();
      housesRef.current = null;
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [lat, lng, name, origin, originsMixed, sports]);

  // --- POI placement: Apple-size pins that never crowd ----------------------
  const relayout = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const canvas = map.getCanvas();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const spot = map.project([lng, lat]);
    const reserved: Box[] = [{
      left: spot.x - SPOT_DOT_SIZE / 2, right: spot.x + SPOT_DOT_SIZE / 2,
      top: spot.y - SPOT_DOT_SIZE / 2, bottom: spot.y + SPOT_DOT_SIZE / 2,
    }];
    // Pins never hide under the control column (2026-12-12).
    const controls = controlsRef.current?.getBoundingClientRect();
    const canvasBox = canvas.getBoundingClientRect();
    if (controls && controls.width > 0) {
      reserved.push({
        left: controls.left - canvasBox.left - 4, right: controls.right - canvasBox.left + 4,
        top: controls.top - canvasBox.top - 4, bottom: controls.bottom - canvasBox.top + 4,
      });
    }
    if (userCoords) {
      const me = map.project([userCoords[1], userCoords[0]]);
      reserved.push({ left: me.x - 12, right: me.x + 12, top: me.y - 12, bottom: me.y + 12 });
    }
    const entries = [...poiMarkersRef.current.values()];
    const placements = layoutPois(
      entries.map(({ poi }) => {
        const point = map.project([poi.lon, poi.lat]);
        return { id: poi.id, category: poi.category, name: poi.name, distance: poi.distance_m, x: point.x, y: point.y };
      }),
      { zoom: map.getZoom(), width, height, selectedId: selectedIdRef.current, reserved },
    );
    // Only the placed pins are on the map: MapLibre repositions every
    // attached marker on each frame, hidden or not.
    for (const entry of entries) {
      const { element, poi, marker } = entry;
      const placement = placements.get(poi.id);
      const visible = Boolean(placement?.visible);
      if (entry.shown !== visible) {
        entry.shown = visible;
        element.hidden = !visible;
        if (visible) {
          marker.addTo(map);
          element.classList.add("is-entering");
        } else {
          marker.remove();
        }
      }
      const label = Boolean(placement?.label);
      if (element.classList.contains("has-label") !== label) element.classList.toggle("has-label", label);
      const selected = poi.id === selectedIdRef.current ? "true" : "false";
      if (element.dataset.selected !== selected) element.dataset.selected = selected;
    }
    if (rootRef.current) rootRef.current.dataset.visiblePois = String([...placements.values()].filter((p) => p.visible).length);
  }, [lat, lng, userCoords]);
  relayoutRef.current = relayout;

  useEffect(() => {
    if (ready && poiZoom) void loadPois();
  }, [loadPois, poiZoom, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const markers = poiMarkersRef.current;
    for (const { marker } of markers.values()) marker.remove();
    markers.clear();
    for (const poi of poiItems) {
      const element = poiElement(poi);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        selectFromPinRef.current(poi.id);
      });
      element.addEventListener("animationend", () => element.classList.remove("is-entering"));
      const marker = new maplibregl.Marker({ element, anchor: "center", subpixelPositioning: true }).setLngLat([poi.lon, poi.lat]);
      markers.set(poi.id, { marker, element, poi, shown: false });
    }
    relayoutRef.current();
  }, [poiItems, ready]);

  useEffect(() => { relayoutRef.current(); }, [sheet, relayout]);

  // --- The rider's own position ---------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!userCoords) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }
    if (!userMarkerRef.current) {
      const element = document.createElement("span");
      element.className = "swd-locator-user";
      element.append(document.createElement("span"));
      element.setAttribute("role", "img");
      element.setAttribute("aria-label", "Dein Standort");
      userMarkerRef.current = new maplibregl.Marker({ element, anchor: "center", subpixelPositioning: true });
    }
    userMarkerRef.current.setLngLat([userCoords[1], userCoords[0]]).addTo(map);
    relayoutRef.current();
  }, [ready, userCoords]);

  const sheetPadding = useCallback(() => {
    const sheetHeight = rootRef.current?.querySelector<HTMLElement>(".swd-locator-sheet")?.offsetHeight ?? 0;
    // Right edge clears the control column, so neither pin lands under it.
    return { top: 72, bottom: Math.max(48, sheetHeight + 32), left: 48, right: 88 };
  }, []);

  const showBoth = useCallback((point: [number, number]) => {
    const map = mapRef.current;
    if (!map) return;
    const bounds = new maplibregl.LngLatBounds([lng, lat], [lng, lat]).extend([point[1], point[0]]);
    requestAnimationFrame(() => map.fitBounds(bounds, {
      padding: sheetPadding(), maxZoom: 15, duration: reducedMotion() ? 0 : 600,
    }));
  }, [lat, lng, sheetPadding]);

  // Since 2026-12-20 the card opens full-screen on every screen (Morph, user
  // decision): it grows in place from the card to the window, and the island
  // appears once the map stands. Until then desktops unlocked it inline.
  const activate = useCallback(() => {
    if (!fullscreen) {
      morphFromRef.current = rootRef.current?.getBoundingClientRect() ?? null;
      setSettled(false);
      setFullscreen(true);
    }
    setActive(true);
  }, [fullscreen]);

  const locate = useCallback(() => {
    if (!canLocate) return;
    setLocateStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const point: [number, number] = [position.coords.latitude, position.coords.longitude];
        saveLocation({ lat: point[0], lon: point[1], source: "gps" });
        setLocateStatus("idle");
        showBoth(point);
      },
      (error) => setLocateStatus(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }, [canLocate, saveLocation, showBoth]);

  const startPicking = useCallback(() => {
    activate();
    setSheet(null);
    setPicking(true);
    const map = mapRef.current;
    if (map && userCoords) map.jumpTo({ center: [userCoords[1], userCoords[0]] });
  }, [activate, userCoords]);

  const confirmPick = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const center = map.getCenter();
    saveLocation({ lat: center.lat, lon: center.lng, source: "manual" });
    setPicking(false);
    setSheet({ kind: "location" });
  }, [saveLocation]);

  const requestZoom = useCallback((delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: reducedMotion() ? 0 : 220 });
  }, []);

  const reloadTiles = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setTilesIncomplete(false);
    tileErrorRef.current = false;
    // A fresh style re-requests every tile; markers are DOM and stay put.
    map.setStyle(standardStyle(viewRef.current, themeRef.current), { diff: false });
  }, []);

  // Karte or Luftbild, flat or as a globe, at the same zoom.
  const chooseView = useCallback((next: MapView) => {
    const map = mapRef.current;
    const previous = viewRef.current;
    if (!map || (next.ground === previous.ground && next.globe === previous.globe && next.depths === previous.depths)) return;
    viewRef.current = next;
    setView(next);
    // A flip of layer visibility and projection: no new style, no reloaded
    // tiles, the camera stays where it is (2026-12-12).
    // Karte ↔ Luftbild: the old ground stays as a still until the new one's
    // tiles are in, then it wipes up over it from the bottom (2026-12-27).
    // The Wassertiefen switch alone flips at once.
    if (next.ground !== previous.ground || next.depths !== previous.depths) {
      const change = () => {
        setGround(map, next.ground, next.depths);
        if (next.ground !== previous.ground) terrainRef.current?.();
        imageryZoomRef.current?.refresh();
        housesRef.current?.refresh();
      };
      const chosen = () => rootRef.current?.querySelector('.swd-island-seg[aria-pressed="true"]') ?? null;
      if (next.ground !== previous.ground) swapGround(map, change, { pulse: chosen });
      else change();
    }
    if (next.globe === previous.globe) {
      // The globe's rim follows the ground (dark around Satellit).
      if (next.globe) map.setSky(skyFor(next, themeRef.current));
      return;
    }
    // The zoom stays as it is (2026-12-27, as on /map); before, the globe
    // flew out to the whole earth and back to the spot.
    map.setProjection({ type: next.globe ? "globe" : "mercator" });
    housesRef.current?.refresh();
    map.setSky(skyFor(next, themeRef.current));
    map.setMinZoom(next.globe ? GLOBE_ZOOM - 0.6 : 2);
  }, []);


  const reloadPois = useCallback(() => {
    poiRequestedRef.current = false;
    void loadPois();
  }, [loadPois]);

  const closeFullscreen = useCallback(() => {
    const finish = () => {
      setFullscreen(false);
      setSettled(false);
      setActive(false);
      setPicking(false);
      setSheet(null);
      setLayersOpen(false);
    };
    const root = rootRef.current;
    const slot = placeholderRef.current?.getBoundingClientRect();
    requestAnimationFrame(() => activationButtonRef.current?.focus({ preventScroll: true }));
    if (!root || !slot || reducedMotion()) { finish(); return; }
    // Morph back: the window shrinks into the card's place, then the card
    // takes over in the same frame.
    setSettled(false);
    setLayersOpen(false);
    setSheet(null);
    setPicking(false);
    const animation = root.animate([
      { top: "0px", left: "0px", width: `${window.innerWidth}px`, height: `${window.innerHeight}px`, borderRadius: "0px" },
      { top: `${slot.top}px`, left: `${slot.left}px`, width: `${slot.width}px`, height: `${slot.height}px`, borderRadius: "14px" },
    ], { duration: MORPH_MS, easing: MORPH_EASE, fill: "forwards" });
    followMorph(animation, mapRef.current);
    animation.onfinish = () => { flushSync(finish); animation.cancel(); };
  }, []);

  // Morph open: from the card's rectangle to the window.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const from = morphFromRef.current;
    morphFromRef.current = null;
    if (!fullscreen || !root) return;
    if (!from || reducedMotion()) { setSettled(true); return; }
    const animation = root.animate([
      { top: `${from.top}px`, left: `${from.left}px`, width: `${from.width}px`, height: `${from.height}px`, borderRadius: "14px" },
      { top: "0px", left: "0px", width: `${window.innerWidth}px`, height: `${window.innerHeight}px`, borderRadius: "0px" },
    ], { duration: MORPH_MS, easing: MORPH_EASE });
    followMorph(animation, mapRef.current);
    animation.onfinish = () => setSettled(true);
    return () => animation.cancel();
  }, [fullscreen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    setInteractive(map, active);
    // A fresh idle starts the warm-up's wider reach without a camera move.
    if (active || fullscreen) map.triggerRepaint();
    // Fullscreen hands focus to its close button (effect below). When the map
    // finished loading only after the tap — the production build, 2026-11-23 —
    // this used to pull focus back onto the canvas.
    if (active && !fullscreen) map.getCanvas().focus({ preventScroll: true });
  }, [active, fullscreen, ready]);

  // Locked, the activation layer covers the canvas: a trackpad pinch (or
  // Ctrl + wheel) and a two-finger pinch still zoom the map, not the page.
  // The plain wheel and one finger keep scrolling the page (2026-12-06).
  useEffect(() => {
    const map = mapRef.current;
    const root = rootRef.current;
    if (!map || !root || !ready || active) return;
    return attachPinchZoom(root, map, { touch: true });
  }, [active, ready]);

  // Desktop only: while activated inline, a plain click on the map (not on a
  // pin, not a drag) locks it again, as before.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || picking || !(active || fullscreen)) return;
    // In fullscreen a plain tap on the map closes the card row (no lock).
    const lock = () => {
      if (sheet) closeSheet();
      else if (!fullscreen) setActive(false);
    };
    map.on("click", lock);
    return () => { map.off("click", lock); };
  }, [active, fullscreen, picking, sheet, closeSheet]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (layersOpen) setLayersOpen(false);
      else if (picking) setPicking(false);
      else if (sheet) closeSheet();
      else if (fullscreen) closeFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeFullscreen, closeSheet, fullscreen, layersOpen, picking, sheet]);

  useEffect(() => {
    if (!fullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => {
      mapRef.current?.resize({ fromResize: true });
      closeButtonRef.current?.focus({ preventScroll: true });
    });
    return () => {
      document.body.style.overflow = previous;
      cancelAnimationFrame(frame);
      requestAnimationFrame(() => mapRef.current?.resize({ fromResize: true }));
    };
  }, [fullscreen]);

  // The full-screen ✕ stands where the page's back arrow stands (2026-12-26):
  // that arrow is fixed at its top-of-page place, so its inline left/top are
  // viewport coordinates, the same as the full-screen map's.
  const [closePlace, setClosePlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!fullscreen) return;
    const back = document.querySelector<HTMLElement>("[data-page-back]");
    const left = Number.parseFloat(back?.style.left ?? "");
    const top = Number.parseFloat(back?.style.top ?? "");
    setClosePlace(Number.isFinite(left) && Number.isFinite(top) ? { left, top } : null);
  }, [fullscreen]);

  if (unavailable) {
    const link = mapLinkProps(lat, lng);
    return (
      <div className="grid h-[clamp(16rem,40svh,20rem)] place-items-center rounded-card bg-band px-6 text-center lg:h-full lg:min-h-[360px]">
        <div>
          <p className="text-ui font-semibold text-ink">{t("locator.mapUnavailable")}</p>
          <a
            href={link.href}
            target={link.target}
            rel={link.rel}
            className="mt-4 inline-flex min-h-11 items-center px-4 py-2 text-ui font-semibold text-ink transition-opacity hover:underline hover:underline-offset-4 hover:opacity-70"
          >
            {t("locator.openExternal")}
          </a>
        </div>
      </div>
    );
  }

  const topOffset = fullscreen ? { top: "calc(0.75rem + env(safe-area-inset-top, 0px))" } : undefined;
  const notice = (() => {
    if (picking) return null;
    if (showLoadingNotice) return { role: "status" as const, text: t("locator.mapLoading") };
    if (tilesIncomplete && !tilesLoading) return { role: "alert" as const, text: t("locator.mapIncomplete"), action: reloadTiles };
    if (!poiZoom || tilesLoading || !poisShown) return null;
    if (poiStatus === "loading") return { role: "status" as const, text: t("locator.placesLoading") };
    if (poiStatus === "error") return { role: "alert" as const, text: t("locator.placesUnavailable"), action: reloadPois };
    if (poiStatus === "ready" && poiItems.length === 0) return { role: "status" as const, text: t("locator.noPlaces") };
    return null;
  })();

  return (
    <>
      {fullscreen && <div ref={placeholderRef} aria-hidden className="h-[clamp(16rem,40svh,20rem)] lg:h-full" />}
      <div
        ref={rootRef}
        data-lenis-prevent={active ? "" : undefined}
        data-map-active={active ? "true" : "false"}
        data-fullscreen={fullscreen ? "true" : "false"}
        data-ground={view.ground}
        data-map-theme={theme}
        data-globe={view.globe ? "true" : "false"}
        data-pois={poisShown ? undefined : "off"}
        data-island-frame
        // Locked: the browser keeps one-finger scrolling, the pinch is ours.
        style={{
          ...(active ? {} : { touchAction: "pan-x pan-y" }),
          // The places' arrows line up under the ✕ and mirror it (2026-12-26).
          ...(fullscreen && closePlace ? { "--poi-row-edge": `${closePlace.left}px` } : {}),
        } as CSSProperties}
        className={`swd-locator-map ${
          fullscreen
            ? "fixed inset-0 z-fullscreen h-[100dvh] w-[100dvw] overflow-hidden"
            : "relative h-[clamp(16rem,40svh,20rem)] w-full min-w-0 max-w-full overflow-hidden rounded-card lg:h-full"
        }`}
      >
        <div ref={containerRef} className="swd-locator-canvas" />

        {picking && <span aria-hidden className="swd-locator-crosshair" />}

        {notice && (
          <div role={notice.role} aria-live="polite" className="swd-locator-notice">
            <span>{notice.text}</span>
            {notice.action && (
              <button type="button" onClick={notice.action} className="min-h-11 shrink-0 px-2 font-semibold underline underline-offset-2">
                {t("locator.reload")}
              </button>
            )}
          </div>
        )}

        {!active && (
          <button
            ref={activationButtonRef}
            type="button"
            aria-label={t("locator.openFullscreen")}
            onClick={(event) => {
              // A tap that lands on a pin opens that pin at once, instead of
              // only unlocking the map and needing a second tap (2026-12-12).
              const pin = event.detail > 0
                ? document.elementsFromPoint(event.clientX, event.clientY)
                  .map((element) => element.closest<HTMLElement>(".swd-poi, .swd-locator-spot"))
                  .find((element): element is HTMLElement => Boolean(element && rootRef.current?.contains(element)))
                : undefined;
              activate();
              pin?.click();
            }}
            className="absolute inset-0 z-map-overlay bg-transparent"
          />
        )}

        {fullscreen && (
          <button
            ref={closeButtonRef}
            type="button"
            aria-label={t("locator.closeFullscreen")}
            onClick={closeFullscreen}
            className={`back-glyph swd-locator-close absolute z-map-control ${closePlace ? "" : "left-3"}${settled ? " is-settled" : ""}`}
            style={closePlace ? { left: closePlace.left, top: closePlace.top } : topOffset}
          >
            <CloseIcon width={18} height={18} />
          </button>
        )}

        {/* The island (2026-12-20): only on the full-screen map, once it
            stands, and out of the way while a card or the pick sheet holds
            the bottom edge. */}
        {fullscreen && !sheet && !picking && (
          <div ref={controlsRef} className={`swd-locator-island${settled ? " is-settled" : ""}`}>
            <MapIsland<MapGround>
              label={t("map.controls")}
              toggle={{
                label: t("locator.layer"),
                value: view.ground,
                options: GROUNDS.map((option) => ({ id: option.id, label: option.label() })),
                onChange: (ground) => { if (ground !== view.ground) chooseView(withGround(view, ground)); },
              }}
              zoom={{ onIn: () => requestZoom(ZOOM_STEP), onOut: () => requestZoom(-ZOOM_STEP), inLabel: t("locator.zoomIn"), outLabel: t("locator.zoomOut") }}
              actions={(
                <>
                  <IslandButton
                    label={t("locator.yourLocation")}
                    onClick={() => {
                      setPicking(false);
                      setSheet({ kind: "location" });
                      if (userCoords) showBoth(userCoords);
                    }}
                  >
                    <LocateGlyph filled={Boolean(location)} />
                  </IslandButton>
                  <a href={spotRoute} target="_blank" rel="noopener noreferrer" aria-label={t("locator.routeInMaps")} title={t("locator.routeShort")} className="swd-island-btn">
                    <RouteGlyph />
                  </a>
                </>
              )}
              layers={{
                label: t("locator.chooseLayer"),
                groupLabel: t("locator.chooseLayer"),
                open: layersOpen,
                onOpenChange: setLayersOpen,
                content: (
                  <>
                    <IslandSwitch
                      id="swd-locator-seafloor" label={t("map.seafloor")} checked={view.ground === "seafloor"} disabled={!seafloorHere} title={t("map.europeOnly")}
                      onChange={(on) => chooseView(on ? withGround(view, "seafloor") : { ...view, ground: landGroundRef.current })}
                    />
                    <IslandSwitch id="swd-locator-depths" label={t("map.depths")} checked={view.depths} disabled={!seafloorHere} title={t("map.europeOnly")} onChange={(on) => chooseView({ ...view, depths: on })} />
                    <IslandSwitch id="swd-locator-globe" label={t("locator.globe")} checked={view.globe} onChange={(on) => chooseView({ ...view, globe: on })} />
                    <IslandSwitch id="swd-locator-dark" label={t("map.darkMap")} checked={theme === "dark"} onChange={(on) => setMapTheme(on ? "dark" : "light")} />
                    <IslandSwitch id="swd-locator-pois" label={t("locator.nearbyPlaces")} checked={poisShown} onChange={setPoisShown} />
                  </>
                ),
              }}
            />
          </div>
        )}

        {picking && <PickSheet onConfirm={confirmPick} onCancel={() => setPicking(false)} />}

        {!picking && poisShown && selectedPoi && rowPois.length > 0 && (
          <PoiCarousel
            pois={rowPois}
            selectedId={selectedPoi.id}
            onSelect={selectFromRow}
            hrefFor={(poi) => placeUrl([poi.lat, poi.lon], { label: poi.name, address: poi.address })}
            unit={units.distance}
            timeZone={timeZone}
          />
        )}
        {!picking && sheet?.kind === "spot" && (
          <SpotSheet
            name={name}
            glyph={<span className="swd-sheet-spot" dangerouslySetInnerHTML={{ __html: selectedSpotHtml(sports) }} />}
            openHref={placeUrl(coords, { label: name })}
            distanceFromYou={distanceToSpot}
            routeRows={routeRows}
            onClose={() => setSheet(null)}
          />
        )}
        {!picking && sheet?.kind === "location" && (
          <LocationSheet
            location={location}
            distanceToSpot={distanceToSpot}
            routeRows={routeRows}
            status={locateStatus}
            canLocate={canLocate}
            syncError={syncError}
            onLocate={locate}
            onPick={startPicking}
            onRemove={() => { saveLocation(null); setLocateStatus("idle"); }}
            onClose={() => setSheet(null)}
          />
        )}

        {!sheet && !picking && (
          <LeafletAttributionDisclosure
            source={view.ground === "satellite" ? "esri" : "openfreemap"}
            heights={view.ground === "terrain"}
            bathymetry={view.depths || view.ground === "seafloor"}
            className={fullscreen ? "!bottom-auto top-[calc(0.75rem+env(safe-area-inset-top,0px))]" : ""}
          />
        )}
      </div>
    </>
  );
}
