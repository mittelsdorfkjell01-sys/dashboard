import { reportMapError } from "./mapErrors";
import { releaseStyleTextures } from "../lib/styleRelease";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "../lib/maplibreWorker";
import "../lib/imageryProtocol";
import { followImageryZoom, type ImageryZoom } from "../lib/imageryZoom";
import type { Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useRegions, useSpotForecast, useSpots } from "../lib/hooks";
import { useMapBack } from "../lib/mapBack";
import { spotPath } from "../lib/spotRoutes";
import { countryName } from "../lib/flags";
import { Link } from "react-router-dom";
import { ChevronLeftIcon } from "../lib/icons";
import type { Spot } from "../lib/types";
import type { WhereSelection } from "../lib/searchSubmit";
import { usePrefs } from "../context/PrefsContext";
import { useSpotOriginsMixed } from "../context/SpotOriginContext";
import { FieldSource } from "../weather-map/FieldSource";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import type { FieldViewportBounds } from "../weather-map/contracts";
import { REGION_FOCUS_ZOOM, SPOT_FOCUS_ZOOM } from "../weather-map/camera";
import { parseFieldUrlState, updateFieldUrl, type ExplorerMode } from "../weather-map/fieldUrlState";
import { useFieldManifest } from "../weather-map/useFieldManifest";
import { ArrowLayer, type ArrowTransition } from "./ArrowLayer";
import { FieldLayer } from "./FieldLayer";
import { ParticleLayer } from "./ParticleLayer";
import ForecastTile, { type TileHour } from "./ForecastTile";
import { playDockMorph, snapshotDock, type DockSnapshot } from "./dockMorph";
import { headlineWaveFromDeg, headlineWaveM, headlineWavePeriodS } from "../lib/waveReading";
import { usePointForecast } from "./pointForecast";
import { groundStyle, groundTilts, setGroundCamera, isLightTier, isSoftwareRendered, keepWeatherOnSurface, MAX_PITCH, NAMES_FROM, showCoastline, syncTerrain, terrainExaggeration, waterMaskStyle, type GroundView } from "./mapStyle";
import { installMouseCamera } from "./mouseCamera";
import { setDepths } from "../lib/mapLook";
import { hasSeafloor } from "../lib/mapTileSources";
import { seafloorDepthAt } from "../lib/seafloorProtocol";
import { TerrainFlowSource, terrainFlowBaseUrl } from "../weather-map/terrainFlow";
import { attachHouses, type Houses3D } from "../lib/buildings/houses3d";
import { WaterMaskTexture } from "./overlayGl";
import { useSiteTheme } from "../lib/theme";
import { getLenis } from "../lib/lenis";
import MapIsland, { IslandButton, IslandDivider, IslandGrounds, IslandSwitch, LocateGlyph } from "../components/map/MapIsland";
import { MODES } from "./mapModes";
import Segmented from "../components/ui/Segmented";
import SpotCallout from "./SpotCallout";
import SpotKeyList from "./SpotKeyList";
import { clusterLeaves, heldMarks, installSpotLayers, showSpotNames, spotMarkAt, updateSpotLayers, whenSpotsDrawn, whenSpotsReady, type SpotLayerState, type SpotMark } from "./spotLayers";
import { ClusterBloom } from "./clusterBloom";
import { clusterFocus } from "./clusterFocus";
import { padInPlace, straightZoomDuration, zoomStraight } from "../lib/straightZoom";
import { swapGround } from "../lib/groundSwap";
import { sameTones, spotTones } from "./spotTones";
import { overviewBounds } from "./overviewBounds";
import { useLiveTones } from "./useLiveTones";
import MapSearch from "./MapSearch";
import { useMapPlaces } from "./useMapPlaces";
import { PoiCarousel } from "../components/locator/LocatorSheets";
import { placeUrl } from "../lib/mapLinks";
import { addStaticSpotImages, drawSpotImagesOnDemand, ensureSelectedImage, NAME_FONT } from "./spotImages";
import { tilesForComponent, tilesForWind, type WaveComponent } from "./fieldSample";
import MapPins from "./MapPins";
import { warmCoarserTiles } from "./tileWarmup";
import { allowsPrefetch } from "../lib/mapPrefetch";
import "./public-map.css";
import { t } from "i18next";
import { intlLocale } from "../lib/i18n/locale";
import { useOnline } from "../lib/useOnline";
import { HELP_ANCHOR } from "../lib/infoSections";

/** Shared URL zoom is Leaflet's 256px convention; MapLibre's world is 512px. */
const toCanvasZoom = (shared: number) => shared - 1;
const toSharedZoom = (canvas: number) => canvas + 1;
/** Close enough for a parking place or a slipway (2026-12-26: "sehr nah
 *  ranzoomen"; before 13). The imagery goes to 19, the drawn map overzooms. */
const MAX_ZOOM = 18;
/** A map without a shared camera frames Europe's spots (2026-12-27), never
 *  closer than this (shared zoom), with room for the search and the controls. */
const OVERVIEW_MAX_ZOOM = 6;
function overviewPadding(map: MapLibreMap) {
  const { clientWidth: width, clientHeight: height } = map.getCanvas();
  const side = Math.min(48, width * 0.1), top = Math.min(96, height * 0.15), bottom = Math.min(120, height * 0.18);
  return { top, bottom, left: side, right: side };
}

/** A tapped or searched spot: close to the beach (N05, 2026-12-22). */
const SPOT_CLOSE_ZOOM = 12.5;
const HOUR_MS = 3_600_000;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const hourKey = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS;
/** A spot, or (wind/waves, 2026-11-21) any tapped point on the map. */
type Selection = { kind: "spot"; id: string } | { kind: "point"; lng: number; lat: number };

/** Ebenen (2026-11-20): the wind is drawn as particles OR arrows, never both. */
interface Layers {
  wind: { field: boolean; display: "particles" | "arrows" };
  waves: { field: boolean; arrows: boolean };
}

/** How far back the clock reaches (2026-11-21: "Jetzt in der Mitte, nach
 *  links in die Vergangenheit"). It can only show what the publication still
 *  carries — in practice the hours since the model run started. */
const PAST_MS = 24 * HOUR_MS;
const FUTURE_MS = 7 * 24 * HOUR_MS;
/** A publication ending further back than this is expired, not a forecast. */
const STALE_AFTER_MS = 6 * HOUR_MS;
function clockTimes(times: string[], now = Date.now()): string[] {
  const ordered = [...times].sort((a, b) => Date.parse(a) - Date.parse(b));
  const inWindow = ordered.filter((time) => { const at = Date.parse(time); return at >= now - PAST_MS && at <= now + FUTURE_MS; });
  return inWindow.length ? inWindow : ordered;
}

/** The spot forecast is the product's own (consensus, calibrated) — say so
 *  with its timestamp instead of an internal model key. */
function spotSourceLabel(generatedAt?: string): string {
  const at = generatedAt ? new Date(generatedAt) : null;
  const stamp = at && !Number.isNaN(at.getTime()) ? t("map.stamp", { at: new Intl.DateTimeFormat(intlLocale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(at) }) : "";
  return t("map.spotSource", { stamp });
}

function visibleBounds(map: MapLibreMap): FieldViewportBounds {
  const bounds = map.getBounds();
  return { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() };
}

/** Do the drawn field tiles reach every corner of the view? Only when they do
 *  not is a mid-gesture swap worth it (it re-seeds the particles). */
/** Web-Mercator tile position (fractional) of a longitude / latitude. */
const tileXf = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
const tileYf = (lat: number, z: number) => {
  const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z;
};
const tileCol = (lon: number, z: number) => Math.floor(tileXf(lon, z));
const tileRow = (lat: number, z: number) => Math.floor(tileYf(lat, z));

function coversView(tiles: DecodedFieldTile[], bounds: maplibregl.LngLatBounds): boolean {
  if (!tiles.length) return false;
  const inside = (lon: number, lat: number) => tiles.some(({ header }) => {
    const x = tileXf(lon, header.z);
    const y = tileYf(lat, header.z);
    return x >= header.x && x <= header.x + 1 && y >= header.y && y <= header.y + 1;
  });
  return inside(bounds.getWest(), bounds.getNorth()) && inside(bounds.getEast(), bounds.getNorth())
    && inside(bounds.getWest(), bounds.getSouth()) && inside(bounds.getEast(), bounds.getSouth());
}

/** The bounds `factor` times as wide and tall around the same centre. */
function widen(bounds: maplibregl.LngLatBounds, factor: number): maplibregl.LngLatBounds {
  const center = bounds.getCenter();
  const halfLon = ((bounds.getEast() - bounds.getWest()) / 2) * factor;
  const halfLat = ((bounds.getNorth() - bounds.getSouth()) / 2) * factor;
  return new maplibregl.LngLatBounds(
    [Math.max(-180, center.lng - halfLon), Math.max(-85, center.lat - halfLat)],
    [Math.min(180, center.lng + halfLon), Math.min(85, center.lat + halfLat)],
  );
}


/** Does a set of decoded tiles belong to the product on screen? */
function tilesAre(tiles: DecodedFieldTile[], product: "wind" | "waves"): boolean {
  const arrays = tiles[0]?.arrays;
  if (!arrays) return false;
  return product === "waves" ? Boolean(arrays.wave_u) : Boolean(arrays.wind_u);
}

/**
 * The public map (2026-11-19 redesign, reworked 2026-11-20): ONE MapLibre
 * surface for Spots, Wind and Wellen. The mode only changes what lies on the
 * ground — camera, spots and clock are shared.
 *
 * Stack, bottom to top: ground · colour field · particles · arrows · place
 * names · spot marks · chrome (back, mode switch, glyph stack, legend, the
 * slim spot bar and the forecast tile).
 *
 * Since stage 2 (2026-12-05) everything up to the spot marks is ONE MapLibre
 * map: field, particles and arrows are custom layers between the ground and
 * the names. Only the hidden water mask is a second map, built on the
 * first visit to the wave map.
 */
/** Spot names: white on imagery, dark on Meeresboden's light land. */
function inkFor(ground: GroundView["ground"]): SpotLayerState["ink"] {
  return ground === "satellite" ? "light" : "dark";
}

export default function PublicMap({ embedded, onSpotSelect }: {
  /** Docked inside a page (results, region, landing): Spots only, with no
   *  mode switch (2026-12-04, user decision; 2026-12-02 to 12-03 it offered
   *  all three), no back button or search, and it never writes the URL.
   *  Without a camera it frames the whole catalogue (the landing page).
   *  `spotsOnly` (the landing page, 2026-12-06) is accepted but implied by
   *  docking itself. `minimal` (results page, 2026-12-06) also drops the
   *  layer glyph and the spot bar: the page shows the chosen spot itself,
   *  through `onSpotSelect`. */
  embedded?: { center?: [number, number]; zoom?: number; spotsOnly?: boolean; minimal?: boolean };
  /** The spot chosen on the map (null once cleared), for a page that shows
   *  it in place of the spot bar. */
  onSpotSelect?: (spot: Spot | null) => void;
} = {}) {
  const goBack = useMapBack();
  const { units } = usePrefs();
  const originsMixed = useSpotOriginsMixed();
  // The page chrome follows the site theme; the map keeps its own look.
  const theme = useSiteTheme();
  const embeddedRef = useRef(Boolean(embedded));
  // The page the map was opened on. A last moveend can land after "Zurück"
  // has already routed away; written then, the map's lat/lon/z ended up on
  // the start page's address (/?mode=spots&…). Only write while still here.
  const mapPathRef = useRef(window.location.pathname);
  const writesUrl = () => !embeddedRef.current && window.location.pathname === mapPathRef.current;
  const rootRef = useRef<HTMLElement | null>(null);
  const isEmbedded = Boolean(embedded);
  // Embedded in a page, the wheel keeps scrolling the page through Lenis (an
  // opted-out map stalled the page's glide as soon as it slid under the
  // pointer, 2026-12-12). Only Ctrl/⌘ + wheel belongs to the map: Lenis
  // already skips Ctrl, and this flag makes it skip ⌘ too, so a zoom never
  // scrolls the page as well.
  useEffect(() => {
    const root = rootRef.current;
    if (!isEmbedded || !root) return;
    const claim = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        (event as WheelEvent & { lenisStopPropagation?: boolean }).lenisStopPropagation = true;
      }
    };
    root.addEventListener("wheel", claim, { capture: true, passive: true });
    return () => root.removeEventListener("wheel", claim, { capture: true });
  }, [isEmbedded]);
  const urlQuery = useRef(new URLSearchParams(embedded ? "" : window.location.search)).current;
  const initialUrl = useRef(embedded
    ? (() => {
      const base = parseFieldUrlState("");
      return { ...base, mode: "spots" as ExplorerMode, center: embedded.center ?? base.center, zoom: embedded.zoom ?? base.zoom };
    })()
    : parseFieldUrlState(window.location.search));
  // Which tabs the map offers: from a spot's Daten tab Wind and Wellen only
  // (`toggle=0`). A map docked in a page (landing, results, region) is a spot
  // overview with no tabs (2026-12-04, user decision; 2026-12-02 to 12-03 it
  // offered all three); the full-screen /map keeps Spots, Wind and Wellen.
  // `only=spots` (2026-11-28 to 2026-12-01) is still honoured for links
  // shared in that time.
  const weatherOnly = urlQuery.get("toggle") === "0";
  const minimal = Boolean(embedded?.minimal);
  // The full-screen map never scrolls, so it keeps no scrollbar gutter: the
  // site's `scrollbar-gutter: stable` left an empty grey strip on the right
  // in Firefox on Windows (2026-12-26).
  useLayoutEffect(() => {
    if (embedded) return;
    const root = document.documentElement;
    root.dataset.fullscreenMap = "";
    return () => { delete root.dataset.fullscreenMap; };
  }, [embedded]);
  const spotsOnly = Boolean(embedded) || urlQuery.get("only") === "spots";
  if (spotsOnly) initialUrl.current.mode = "spots";
  const hasUrlCamera = useRef(embedded ? Boolean(embedded.center) : urlQuery.has("lat"));
  const initialSpot = useRef(urlQuery.get("spot") ?? undefined);

  const [mode, setModeState] = useState<ExplorerMode>(initialUrl.current.mode);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const product: "wind" | "waves" = mode === "waves" ? "waves" : "wind";
  const [component, setComponent] = useState<WaveComponent>("total");
  const [layers, setLayers] = useState<Layers>(() => ({
    // The wind's colour field starts off (2026-12-28): the map stays as it is
    // and the streaks carry the colour; the Ebenen switch brings the field back.
    wind: { field: false, display: reducedMotion() ? "arrows" : "particles" },
    waves: { field: true, arrows: true },
  }));

  // --- ground: Satellit (default since 2026-12-28) or Meeresboden, flat or as a globe
  const [view, setView] = useState<GroundView>({ ground: "satellite", globe: false, depths: false });
  /** Tilt and compass of the view, for tests and debugging. */
  const [camera, setCamera] = useState({ tilted: false, bearing: 0, europe: true });
  const viewRef = useRef(view);
  viewRef.current = view;

  // --- map ------------------------------------------------------------------
  const groundRef = useRef<HTMLDivElement>(null);
  const maskRef = useRef<HTMLDivElement>(null);
  const bloomRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<{ center: [number, number]; bounds: FieldViewportBounds }>();
  /** The coastline over a colour field: only while one is drawn (2026-12-28: over the bare Meeresboden it drew a dark seam where sea and river meet). */
  const coastRef = useRef(false);
  const layersRef = useRef<{ field?: FieldLayer; particles?: ParticleLayer; arrows?: ArrowLayer; mask?: MapLibreMap; waterMask?: WaterMaskTexture }>({});
  /** Creates the hidden water mask on first use (set by the map effect). */
  const ensureMaskRef = useRef<() => MapLibreMap | undefined>(() => undefined);
  const spotNamesRef = useRef(new Map<string, string>());
  const spotStateRef = useRef<SpotLayerState>({ spots: [], originsMixed: false, selected: null, spotsMode: initialUrl.current.mode === "spots", callout: initialUrl.current.mode === "spots" && !embedded?.minimal, ink: inkFor("satellite") });

  useEffect(() => {
    if (!groundRef.current || !maskRef.current) return;
    let ground: MapLibreMap;
    const maskContainer = maskRef.current;
    const camera = { center: initialUrl.current.center, zoom: toCanvasZoom(initialUrl.current.zoom) };
    try {
      ground = new maplibregl.Map({
        container: groundRef.current, style: groundStyle(viewRef.current), ...camera,
        // Tilting and turning (2026-12-26 tilt, 2026-12-27 turning too): two
        // fingers on a phone, right-click and drag on a computer, on
        // Meeresboden only (setGroundCamera). Not inside a page.
        minZoom: 1.5, maxZoom: MAX_ZOOM, attributionControl: false,
        dragRotate: !embeddedRef.current, pitchWithRotate: !embeddedRef.current,
        maxPitch: embeddedRef.current || !groundTilts(viewRef.current) ? 0 : MAX_PITCH,
        // Names fade in and out as they win or lose their place (2026-12-02;
        // before 0, so labels blinked on every zoom step).
        touchPitch: !embeddedRef.current, renderWorldCopies: false, fadeDuration: 180,
        // Inside a page the wheel and one finger keep scrolling the page; the
        // map takes Ctrl/⌘ + wheel and two fingers (2026-11-28).
        cooperativeGestures: embeddedRef.current,
        locale: {
          "CooperativeGesturesHandler.WindowsHelpText": t("map.ctrlWheel"),
          "CooperativeGesturesHandler.MacHelpText": t("map.cmdWheel"),
          "CooperativeGesturesHandler.MobileHelpText": t("map.twoFingers"),
        },
      });
      setGroundCamera(ground, !embeddedRef.current && groundTilts(viewRef.current));
      if (!embeddedRef.current) installMouseCamera(ground, { turn: true });
      // The "Ctrl + scroll" hint is for someone wheeling ON the map. A page
      // already gliding (Lenis) carries the map under a resting pointer, and
      // every wheel tick then flashed the dark hint on and off across the
      // map while the page scrolled past it. While the page is in motion the
      // tick is left to the page; a wheel that starts on the map still shows
      // the hint once. MapLibre adds its class right after this event fires,
      // so it is taken off again in a microtask, before anything is painted.
      if (embeddedRef.current) {
        ground.on("cooperativegestureprevented", (event) => {
          if (event.gestureType !== "wheel_zoom" || !getLenis()?.isScrolling) return;
          const hint = ground.getCanvasContainer().querySelector(".maplibregl-cooperative-gesture-screen");
          queueMicrotask(() => hint?.classList.remove("maplibregl-show"));
        });
      }
    } catch (error) {
      setMapError(reportMapError("start", error));
      return;
    }
    const waterMask = new WaterMaskTexture(() => (modeRef.current === "waves" ? layersRef.current.mask?.getCanvas() ?? null : null));
    layersRef.current.waterMask = waterMask;
    // Hidden water mask (white = sea) that cuts the wave colour at the real
    // coastline; its pixels are read by the field layer, hence preserved.
    // Built on the first visit to the wave map (2026-12-06): Spots and Wind —
    // and so every map embedded in a page — never need it, and it cost a
    // WebGL context and a tile load each.
    ensureMaskRef.current = () => {
      if (layersRef.current.mask) return layersRef.current.mask;
      let mask: MapLibreMap;
      try {
        mask = new maplibregl.Map({
          container: maskContainer, style: waterMaskStyle(viewRef.current),
          center: ground.getCenter(), zoom: ground.getZoom(),
          minZoom: viewRef.current.globe ? 0.6 : 1.5, maxZoom: MAX_ZOOM, attributionControl: false, interactive: false, renderWorldCopies: false, fadeDuration: 0,
          canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
        });
      } catch {
        // Without the mask the wave colour stops at the model's coarse coast.
        return undefined;
      }
      mask.jumpTo({ padding: ground.getPadding() });
      mask.on("style.load", () => syncTerrain(mask, ground.getPitch() > 0.5, isSoftwareRendered(ground), terrainExaggeration(viewRef.current.ground)));
      // The mask paints a frame after the camera moved; repaint the ground
      // with its new picture, so the coast cut never trails behind a pan.
      mask.on("render", () => { waterMask.markDirty(); if (modeRef.current === "waves") ground.triggerRepaint(); });
      layersRef.current.mask = mask;
      return mask;
    };
    // The weather layers, between the ground and the names (stage 2,
    // 2026-12-05). Every style load (Satellit / Meeresboden, globe) starts without
    // them, so they go in again each time.
    const installWeather = () => {
      const { field, particles, arrows } = layersRef.current;
      if (!ground.getLayer(NAMES_FROM)) return;
      for (const layer of [field, particles, arrows]) if (layer && !ground.getLayer(layer.id)) ground.addLayer(layer, NAMES_FROM);
      showCoastline(ground, coastRef.current);
    };
    ground.on("style.load", installWeather);
    // WebGL context lost (option 1, 2026-12-28; iOS drops it under memory
    // pressure, e.g. after switching to the camera): MapLibre rebuilds its own
    // style on restore and fires style.load, which puts the weather layers
    // back; their GL objects died with the context, so they forget them here
    // and build new ones in onAdd.
    ground.on("webglcontextlost", () => {
      const { field, particles, arrows } = layersRef.current;
      field?.contextLost();
      particles?.contextLost();
      arrows?.contextLost();
      waterMask.contextLost();
    });
    // The spots sit on top of the names (2026-12-03, before DOM buttons
    // re-projected per frame); they too are installed on every style load.
    // Names and counts are drawn in the house fonts, hence the font wait.
    const stopSpotImages = drawSpotImagesOnDemand(ground, () => spotNamesRef.current);
    const fonts = document.fonts?.load ? Promise.all([document.fonts.load(NAME_FONT), document.fonts.load("700 13px Manrope")]).catch(() => undefined) : Promise.resolve();
    const installSpots = () => {
      void fonts.then(() => {
        // Not `isStyleLoaded()`: that also waits for every tile. A style
        // swapped meanwhile throws here and installs on its own style.load.
        if (ground.getSource("swd-spots")) return;
        try {
          addStaticSpotImages(ground);
          installSpotLayers(ground, spotStateRef.current);
        } catch {
          return;
        }
        // The chosen spot's disc is loaded from its sport glyph; a new style
        // dropped it, so draw it again and re-set the source to place it.
        const chosen = spotStateRef.current.selected;
        if (chosen) void ensureSelectedImage(ground, chosen.spot.sports).then(() => updateSpotLayers(ground, spotStateRef.current, { selected: true }));
      });
    };
    ground.on("style.load", installSpots);
    // Tilted, the ground (and the hidden water mask) stand on real terrain;
    // flat they carry none. A new style starts without terrain.
    const software = () => isSoftwareRendered(ground);
    const keepTerrain = () => {
      const exaggeration = terrainExaggeration(viewRef.current.ground);
      syncTerrain(ground, ground.getPitch() > 0.5, software(), exaggeration);
      const mask = layersRef.current.mask;
      if (mask?.isStyleLoaded()) syncTerrain(mask, ground.getPitch() > 0.5, software(), exaggeration);
    };
    // Wind, colour and arrows stay on the water, also over the seafloor.
    keepWeatherOnSurface(ground);
    const terrainOnTilt = () => { if (ground.getPitch() > 0.5 && !ground.getTerrain()) keepTerrain(); };
    ground.on("style.load", keepTerrain);
    ground.on("pitch", terrainOnTilt);
    ground.on("pitchend", keepTerrain);
    const noteCamera = () => {
      const center = ground.getCenter();
      const next = { tilted: ground.getPitch() > 0.5, bearing: Math.round(ground.getBearing()), europe: hasSeafloor(center.lng, center.lat) };
      // Most moves change none: no re-render then.
      setCamera((current) => (current.tilted === next.tilted && current.bearing === next.bearing && current.europe === next.europe ? current : next));
    };
    ground.on("moveend", noteCamera);
    // Start once the STYLE is ready, not on "load": "load" also waits for
    // every first tile, and a height tile that never answers (blocked
    // network, MapLibre 6.19) kept the whole map from starting (2026-11-28).
    const start = () => {
      try {
        ground.getCanvas().setAttribute("aria-label", t("map.canvasLabel"));
        const field = new FieldLayer(ground, waterMask);
        const particles = new ParticleLayer(ground);
        const arrows = new ArrowLayer(ground, waterMask);
        layersRef.current.field = field;
        layersRef.current.particles = particles;
        layersRef.current.arrows = arrows;
        // Terrain response (docs/terrain-flow.md): the animation only.
        const base = terrainFlowBaseUrl();
        if (base) {
          const terrain = new TerrainFlowSource(base, () => { field.terrainChanged(); arrows.terrainChanged(); ground.triggerRepaint(); });
          terrain.setMapZoom(ground.getZoom());
          ground.on("zoom", () => terrain.setMapZoom(ground.getZoom()));
          particles.setTerrain(terrain);
          field.setTerrain(terrain);
          arrows.setTerrain(terrain);
        }
        installWeather();
        setMap(ground);
        // Without a GPU: arrows and their colour field instead of particles (option 7).
        if (isLightTier(ground)) setLayers((current) => (current.wind.display === "arrows" ? current : { ...current, wind: { field: true, display: "arrows" } }));
        // End-to-end tests reach the live map (context loss, GL counts); only
        // when a test asked for it before the page loaded.
        const probe = window as unknown as { __swdMapTest?: boolean; __swdMap?: MapLibreMap };
        if (probe.__swdMapTest) probe.__swdMap = ground;
        const center = ground.getCenter();
        setViewport({ center: [center.lng, center.lat], bounds: visibleBounds(ground) });
      } catch (error) {
        setMapError(reportMapError("webgl", error));
      }
    };
    if (ground.isStyleLoaded()) start();
    else ground.once("style.load", start);
    ground.on("move", () => {
      // The water mask only matters on the wave map; elsewhere it stays put
      // instead of rendering a second map on every frame (2026-12-02). It is
      // brought to the camera when the wave map opens. The padding travels
      // too (2026-11-21): `easeTo({ padding })` on a spot tap keeps it on the
      // ground map, and without it the mask sat offset from the ground.
      if (modeRef.current === "waves") layersRef.current.mask?.jumpTo({ center: ground.getCenter(), zoom: ground.getZoom(), pitch: ground.getPitch(), bearing: ground.getBearing(), padding: ground.getPadding() });
    });
    const resize = new ResizeObserver(() => requestAnimationFrame(() => { ground.resize(); layersRef.current.mask?.resize(); }));
    resize.observe(groundRef.current);
    // Coarser tiles are fetched ahead while the map idles, so zooming out
    // finds them in the cache (2026-12-02): land detail and the imagery a
    // few levels (2026-12-21).
    const stopWarming = warmCoarserTiles(ground, [
      { id: "base", levels: 4, budget: 80 },
      { id: "imagery", levels: 3 },
    ], allowsPrefetch);
    return () => {
      stopWarming();
      stopSpotImages();
      ground.off("style.load", installSpots);
      ground.off("style.load", installWeather);
      ground.off("style.load", keepTerrain);
      ground.off("pitch", terrainOnTilt);
      ground.off("pitchend", keepTerrain);
      ground.off("moveend", noteCamera);
      resize.disconnect();
      layersRef.current.particles?.destroy();
      layersRef.current.arrows?.destroy();
      layersRef.current.field?.destroy();
      waterMask.destroy();
      const mask = layersRef.current.mask;
      layersRef.current = {};
      ensureMaskRef.current = () => undefined;
      // MapLibre frees each map's WebGL context on remove.
      mask?.remove();
      ground.remove();
      setMap(null);
    };
  }, []);

  // --- data -----------------------------------------------------------------
  const { data: spotsData, error: spotsError, reload: reloadSpots } = useSpots({ limit: 500 });
  const spots = useMemo(() => (spotsData ?? []).filter((spot) => spot.coords), [spotsData]);
  const { data: regions } = useRegions();

  const [fieldAt, setFieldAt] = useState<number>();
  const requestedDay = useMemo(() => {
    // Past hours come from the current publication; only a later day may
    // need a model that reaches further.
    if (fieldAt === undefined || fieldAt <= Date.now() || new Date(fieldAt).toDateString() === new Date().toDateString()) return undefined;
    return new Date(hourKey(fieldAt)).toISOString().slice(0, 10) + "T12:00:00.000Z";
  }, [fieldAt]);
  const { state: manifestState, reload: reloadManifest } = useFieldManifest(undefined, viewport?.center, viewport?.bounds, product, requestedDay);
  const manifestResponse = manifestState.data;
  const manifest = useMemo(() => {
    const candidate = manifestResponse?.manifest;
    if (!candidate) return undefined;
    const names = new Set(candidate.variables.map((variable) => variable.name));
    // A publication whose last hour is long past is no forecast any more
    // (2026-12-25: the wave map still offered a run from 2026-11-19 whose
    // tiles were gone, and said "Failed to fetch"). Then the map says the
    // field is not available instead of showing an old clock.
    const lastAt = Math.max(...candidate.valid_times.map((time) => Date.parse(time)));
    // An empty list is a broken publication: its own error says so.
    if (Number.isFinite(lastAt) && lastAt < Date.now() - STALE_AFTER_MS) return undefined;
    return (product === "waves" ? names.has("wave_u") : names.has("wind_u")) ? candidate : undefined;
  }, [manifestResponse, product]);
  const source = useMemo(() => (manifest ? new FieldSource(manifest) : null), [manifest]);
  // Only offer the wave parts the publication actually carries.
  const components = useMemo<WaveComponent[]>(() => {
    if (product !== "waves" || !manifest) return ["total"];
    const names = new Set<string>(manifest.variables.map((variable) => variable.name));
    return (["total", "swell", "sea"] as const).filter((key) => key === "total" || names.has(key === "swell" ? "primary_swell_height" : "wind_sea_height"));
  }, [manifest, product]);
  useEffect(() => { if (!components.includes(component)) setComponent("total"); }, [components, component]);

  // --- clock ----------------------------------------------------------------
  const horizon = useMemo(() => {
    const times = clockTimes(manifest?.valid_times ?? []);
    if (!times.length) return null;
    const publishedFrom = Date.parse(times[0]);
    const activeTo = Date.parse(times[times.length - 1]);
    const reach = (manifestResponse?.available_models ?? [])
      .filter((model) => model.covers_viewport !== false && model.covers_point !== false && model.valid_to)
      .map((model) => Date.parse(model.valid_to!))
      .filter(Number.isFinite);
    const publishedTo = Math.max(activeTo, ...reach);
    const nowAt = Math.min(Math.max(Date.now(), publishedFrom), activeTo);
    return { publishedFrom, publishedTo, nowAt };
  }, [manifest, manifestResponse?.available_models]);
  const hours = useMemo(() => {
    if (!horizon) return [];
    const list: number[] = [];
    // From the oldest published hour (past) through now to the horizon, so
    // "Jetzt" sits mid-strip with history to its left.
    for (let at = Math.ceil(horizon.publishedFrom / HOUR_MS) * HOUR_MS; at <= horizon.publishedTo && list.length < 24 * 8; at += HOUR_MS) list.push(at);
    return list;
  }, [horizon]);
  useEffect(() => {
    if (!horizon || !hours.length) return;
    setFieldAt((current) => (current === undefined || current < hours[0] || current > hours[hours.length - 1]
      ? hours.reduce((best, hour) => (Math.abs(hour - horizon.nowAt) < Math.abs(best - horizon.nowAt) ? hour : best), hours[0])
      : current));
  }, [horizon, hours]);

  const transitionRef = useRef<ArrowTransition>("smooth");
  const changeTime = useCallback((at: number, how: { scrub: boolean } = { scrub: false }) => {
    transitionRef.current = how.scrub ? "instant" : "smooth";
    setFieldAt(at);
  }, []);

  // --- field tiles ------------------------------------------------------------
  const tilesRef = useRef<DecodedFieldTile[]>([]);
  const updateTonesRef = useRef<(tiles: DecodedFieldTile[]) => void>(() => undefined);
  const requestRef = useRef<AbortController | null>(null);
  const paintRef = useRef<() => void>(() => undefined);
  const loadRef = useRef<(options?: { fromCache?: boolean }) => void>(() => undefined);
  /** When the field last loaded (the offline line's "Stand", option 4). */
  const fieldLoadedAt = useRef(0);

  const drawField = useCallback(() => {
    const { field } = layersRef.current;
    const current = tilesRef.current;
    const matches = mode !== "spots" && tilesAre(current, product);
    const on = matches && (mode === "wind" ? layers.wind.field : layers.waves.field);
    field?.setWaveComponent(component);
    field?.setData(on ? (mode === "waves" ? tilesForComponent(current, component) : tilesForWind(current)) : [], mode === "waves" ? "waves" : "wind", mode === "waves");
  }, [mode, product, layers, component]);

  paintRef.current = () => {
    const { particles, arrows, field } = layersRef.current;
    const current = tilesRef.current;
    const matches = mode !== "spots" && tilesAre(current, product);
    // The map keeps one mid tone in both themes (2026-11-28), so the field
    // and particles keep their light-ground tuning too.
    field?.setDark(false);
    particles?.setDark(false);
    particles?.setColoured(!layers.wind.field);
    drawField();
    const particlesOn = matches && mode === "wind" && layers.wind.display === "particles" && !reducedMotion();
    particles?.setData(source, particlesOn ? current : []);
    particles?.setRunning(particlesOn);
    const arrowsOn = matches && (mode === "wind" ? layers.wind.display === "arrows" || reducedMotion() : layers.waves.arrows);
    arrows?.setVisible(arrowsOn);
    arrows?.setWaterMask(mode === "waves");
    if (matches) arrows?.setData(current, product, component, transitionRef.current);
  };

  // Each spot's core colour (DESIGN.md, The Spot Mark Rule, 2026-12-26),
  // read from the tiles just loaded for the clock hour.
  const updateTones = (tiles: DecodedFieldTile[]) => {
    if (!map || !tilesAre(tiles, product)) return;
    const next = spotTones(spots, tiles, product);
    const current = spotStateRef.current.tones;
    if (current && sameTones(current, next)) return;
    spotStateRef.current = { ...spotStateRef.current, tones: next };
    updateSpotLayers(map, spotStateRef.current, { spots: true });
  };
  updateTonesRef.current = updateTones;

  // `fromCache`: a mid-gesture swap — only the tiles of the view itself, all
  // already decoded, and no prefetching from inside a pan.
  // Spots loads the wind tiles too (2026-12-26): not drawn, only read for the
  // spot colours, so it shows no loading state and no error of its own.
  loadRef.current = ({ fromCache = false } = {}) => {
    if (!map || !source || fieldAt === undefined) return;
    const quiet = mode === "spots";
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const validAt = new Date(fieldAt).toISOString();
    const buffer = !fromCache && allowsPrefetch() ? 1 : 0;
    const cached = source.hasViewportAt(map.getBounds(), map.getZoom(), validAt, buffer);
    if (!cached && !quiet) layersRef.current.arrows?.setLoading(true);
    source.loadViewportAt(map.getBounds(), map.getZoom(), validAt, controller.signal, quiet ? 0 : buffer)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        tilesRef.current = loaded;
        paintRef.current();
        updateTones(loaded);
        transitionRef.current = "smooth";
        if (quiet) return;
        fieldLoadedAt.current = Date.now();
        setMapError(null);
        if (fromCache) return;
        const next = hours.find((hour) => hour > fieldAt);
        if (next && allowsPrefetch()) void source.prefetchViewport(map.getBounds(), map.getZoom(), new Date(next).toISOString(), buffer);
        // The coarser field for this hour too (2026-12-02): zooming out then
        // swaps to cached tiles mid-gesture instead of loading after it.
        if (allowsPrefetch()) for (const step of [1, 2]) void source.prefetchViewport(widen(map.getBounds(), 2 ** step), map.getZoom() - step, validAt, 0);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || quiet) return;
        layersRef.current.arrows?.setLoading(false);
        // Offline (option 4): what is loaded stays, the status line says so;
        // no error card over a map that still shows its data.
        if (!navigator.onLine) { console.warn("[map] offline", error); return; }
        setMapError(reportMapError("data", error));
      });
  };

  useEffect(() => { loadRef.current(); }, [map, source, fieldAt, mode]);
  // Another product's colours do not carry over: ink until its tiles arrive.
  useEffect(() => {
    if (!map || !spotStateRef.current.tones?.size) return;
    spotStateRef.current = { ...spotStateRef.current, tones: null };
    updateSpotLayers(map, spotStateRef.current, { spots: true });
  }, [map, product]);
  // Without a public field the colours come from the spots' point
  // forecasts (user decision 2026-12-26); the field takes over once it is live.
  const liveToneMap = useLiveTones(map, spots, product, !minimal && manifestState.status !== "loading" && !source);
  useEffect(() => {
    if (!map || source || !liveToneMap.size) return;
    const current = spotStateRef.current.tones;
    if (current && sameTones(current, liveToneMap)) return;
    spotStateRef.current = { ...spotStateRef.current, tones: liveToneMap };
    updateSpotLayers(map, spotStateRef.current, { spots: true });
  }, [map, source, liveToneMap]);
  useEffect(() => { paintRef.current(); }, [layers, component, mode, product, map, source]);
  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    if (!map) return;
    const onMoveEnd = () => {
      const center = map.getCenter();
      setViewport({ center: [center.lng, center.lat], bounds: visibleBounds(map) });
      if (writesUrl()) updateFieldUrl({ mode, center: [center.lng, center.lat], zoom: toSharedZoom(map.getZoom()), validAt: undefined, model: undefined });
      loadRef.current();
    };
    // Mid-gesture (2026-12-02): when the tiles for the view under the finger
    // are already cached (prefetched coarser levels), switch to them right
    // away instead of after the gesture — no network, a few times a second.
    let lastSwap = 0;
    let lastKey = "";
    const onMove = () => {
      if (mode === "spots" || !source || fieldAt === undefined) return;
      const now = performance.now();
      if (now - lastSwap < 180) return;
      lastSwap = now;
      const bounds = map.getBounds();
      if (coversView(tilesRef.current, bounds)) return;
      // Once per distinct set of tiles: at the edge of the model's domain the
      // corners stay uncovered, and re-swapping the same set would re-seed
      // the particles a few times a second.
      const z = source.sourceZoom(map.getZoom());
      const key = `${z}/${tileCol(bounds.getWest(), z)}-${tileCol(bounds.getEast(), z)}/${tileRow(bounds.getNorth(), z)}-${tileRow(bounds.getSouth(), z)}`;
      if (key === lastKey) return;
      if (source.hasViewportAt(bounds, map.getZoom(), new Date(fieldAt).toISOString(), 0)) { lastKey = key; loadRef.current({ fromCache: true }); }
    };
    map.on("move", onMove);
    map.on("moveend", onMoveEnd);
    return () => { map.off("move", onMove); map.off("moveend", onMoveEnd); };
  }, [map, mode, source, fieldAt]);

  // The mask only follows the camera on the wave map: built on the first
  // entry, caught up on every later one.
  useEffect(() => {
    if (!map || mode !== "waves") return;
    const mask = ensureMaskRef.current();
    const { waterMask } = layersRef.current;
    if (!mask) return;
    mask.jumpTo({ center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), padding: map.getPadding() });
    // Whatever it last drew belongs to an older camera.
    waterMask?.markDirty();
  }, [map, mode]);

  // The overview without a shared camera (the landing's map pill) opens over
  // Europe with all its spots in view (2026-12-27; 2026-12-26 it opened close
  // in on the densest coast — the Canaries).
  const framed = useRef(false);
  useEffect(() => {
    if (!map || framed.current || hasUrlCamera.current || !spots.length) return;
    framed.current = true;
    const bounds = overviewBounds(spots);
    if (bounds) map.fitBounds(bounds, { padding: overviewPadding(map), maxZoom: toCanvasZoom(OVERVIEW_MAX_ZOOM), duration: 0 });
  }, [map, spots]);

  // --- selection --------------------------------------------------------------
  const [selection, setSelection] = useState<Selection | null>(() => (initialSpot.current ? { kind: "spot", id: initialSpot.current } : null));
  const [layersOpen, setLayersOpen] = useState(false);
  // "Orte" (2026-12-26): the spot page's places around the spots in view.
  const [placesOn, setPlacesOn] = useState(false);
  const places = useMapPlaces(map, spots, placesOn && !minimal, () => setSelection(null));
  const placeOpen = Boolean(places.selected && places.row.length > 0);
  const placeOpenRef = useRef(placeOpen);
  placeOpenRef.current = placeOpen;
  const clearPlace = places.clear;
  const dismissPlace = places.dismiss;
  useEffect(() => { if (selection) clearPlace(); }, [clearPlace, selection]);
  const selectedSpot = selection?.kind === "spot" ? spots.find((spot) => spot.id === selection.id) ?? null : null;
  const onSpotSelectRef = useRef(onSpotSelect);
  onSpotSelectRef.current = onSpotSelect;
  useEffect(() => { onSpotSelectRef.current?.(selectedSpot); }, [selectedSpot]);

  // --- spot layers ------------------------------------------------------------------
  useEffect(() => {
    spotNamesRef.current = new Map(spots.map((spot) => [spot.id, spot.name]));
    spotStateRef.current = { ...spotStateRef.current, spots, originsMixed };
    if (map) updateSpotLayers(map, spotStateRef.current, { spots: true });
    if (map) updateTonesRef.current(tilesRef.current);
  }, [map, spots, originsMixed]);
  useEffect(() => {
    spotStateRef.current = { ...spotStateRef.current, spotsMode: mode === "spots", callout: mode === "spots" && !minimal };
    if (map) updateSpotLayers(map, spotStateRef.current, { mode: true });
  }, [map, mode, minimal]);
  useEffect(() => {
    if (!selectedSpot) {
      spotStateRef.current = { ...spotStateRef.current, selected: null };
      if (map) updateSpotLayers(map, spotStateRef.current, { selected: true });
      return;
    }
    if (!map) return;
    let current = true;
    // The disc appears once its sport glyph is drawn; until then the spot
    // keeps its dot, so it never vanishes.
    void ensureSelectedImage(map, selectedSpot.sports).then((image) => {
      if (!current) return;
      spotStateRef.current = { ...spotStateRef.current, selected: { spot: selectedSpot, image } };
      updateSpotLayers(map, spotStateRef.current, { selected: true });
    }).catch(() => undefined);
    return () => { current = false; };
  }, [map, selectedSpot]);
  // --- mode -------------------------------------------------------------------
  const setMode = (next: ExplorerMode) => {
    if (next === mode) return;
    setModeState(next);
    // Replace, not push (2026-11-21): a mode is a view of the same page, so
    // "Zurück" leaves the map instead of stepping through Wellen → Wind → Spots.
    if (writesUrl()) updateFieldUrl({ mode: next });
    // A tapped point only exists on the weather maps.
    if (next === "spots" && selection?.kind === "point") setSelection(null);
    setLayersOpen(false);
  };
  useEffect(() => {
    const onPop = () => {
      const next = parseFieldUrlState(window.location.search).mode;
      setModeState(next);
    };
    if (embeddedRef.current) return;
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [map]);


  // 3D houses on Meeresboden from zoom 15 (Gelände is gone since 2026-12-28), and the streaks
  // flowing round them (2026-12-27, docs/buildings-3d.md). Not inside a page.
  const housesRef = useRef<Houses3D | null>(null);
  useEffect(() => {
    // No houses without a GPU (light tier, option 7).
    if (!map || embeddedRef.current || isLightTier(map)) return;
    const houses = attachHouses(map, {
      wanted: () => groundTilts(viewRef.current),
      onField: (field) => { layersRef.current.particles?.setHouses(field); map.triggerRepaint(); },
      onHouses: (count) => { if (groundRef.current) groundRef.current.dataset.houses = String(count); },
    });
    housesRef.current = houses;
    return () => { houses.remove(); housesRef.current = null; layersRef.current.particles?.setHouses(null); };
  }, [map]);

  // Satellit zooms only as deep as Esri has pictures where the map looks.
  const imageryZoomRef = useRef<ImageryZoom | null>(null);
  useEffect(() => {
    if (!map) return;
    const follow = followImageryZoom(map, { maxZoom: MAX_ZOOM, active: () => viewRef.current.ground === "satellite" });
    imageryZoomRef.current = follow;
    return () => { follow.dispose(); imageryZoomRef.current = null; };
  }, [map]);

  /** The 3D view left for a flat one (Satellit, the globe), taken up again
   *  on the way back to Meeresboden (2026-12-28: "man soll einfach in der
   *  3D-Sicht bleiben"; before, the way back landed flat). */
  const leftTiltRef = useRef<{ pitch: number; bearing: number } | null>(null);

  // Satellit / Meeresboden and the globe: the map and its water mask take
  // the new style (the projection lives in it); weather layers, coastline and
  // spots go back in on its style.load. The globe keeps the zoom (2026-12-27).
  const restyle = useCallback((next: GroundView, previous: GroundView) => {
    const { mask } = layersRef.current;
    if (!map) return;
    // Only the depths: their layers are in every style, a flip is enough.
    if (next.ground === previous.ground && next.globe === previous.globe) {
      if (next.depths !== previous.depths) setDepths(map, next.depths);
      return;
    }
    // The camera first, on the style still in place: Satellit and the globe
    // stay flat and north-up, so a tilted or turned view levels out under the
    // still of the old ground and the new one wipes in already flat
    // (2026-12-27). Back on Meeresboden the 3D view comes back as it was.
    // Done after setStyle, the levelling dropped the terrain of a style
    // still loading: MapLibre threw, and the still of the old ground stayed
    // until the next switch (2026-12-28, "von Seafloor zu Satellit buggt es").
    if (!embeddedRef.current) {
      const tilts = groundTilts(next);
      if (!tilts && groundTilts(previous) && (map.getPitch() > 0.5 || Math.abs(map.getBearing()) > 0.5)) {
        leftTiltRef.current = { pitch: map.getPitch(), bearing: map.getBearing() };
      }
      setGroundCamera(map, tilts);
      const back = tilts ? leftTiltRef.current : null;
      if (back) {
        leftTiltRef.current = null;
        map.jumpTo(back);
      }
      if (mask) mask.jumpTo(tilts ? { pitch: map.getPitch(), bearing: map.getBearing() } : { pitch: 0, bearing: 0 });
    }
    spotStateRef.current = { ...spotStateRef.current, ink: inkFor(next.ground) };
    releaseStyleTextures(map);
    map.setStyle(groundStyle(next), { diff: false });
    if (mask) releaseStyleTextures(mask);
    mask?.setStyle(waterMaskStyle(next), { diff: false });
    imageryZoomRef.current?.refresh();
    housesRef.current?.refresh();
    if (next.globe === previous.globe) return;
    const floor = next.globe ? 0.6 : 1.5;
    // The zoom stays as it is (2026-12-27: "bei der gleichen Zoom-Stärke
    // bleiben"); before, the globe flew out to 1.6 and the flat map in to 4.
    for (const target of [map, mask]) target?.setMinZoom(floor);
  }, [map]);
  const applyView = useCallback((next: GroundView) => {
    const previous = viewRef.current;
    setView(next);
    viewRef.current = next;
    if (!map) return;
    // The depths alone are a flip of layers, nothing to bridge.
    if (next.ground === previous.ground && next.globe === previous.globe) {
      restyle(next, previous);
      return;
    }
    // The old ground stays as a still until the new one has loaded, then the
    // new one wipes up over it from the bottom (2026-12-27).
    const chosen = () => rootRef.current?.querySelector('.swd-island-ground[aria-checked="true"] .swd-island-thumb') ?? null;
    swapGround(map, () => restyle(next, previous), {
      pulse: () => (next.ground !== previous.ground ? chosen() : null),
    });
  }, [map, restyle]);

  // A style still loading gets the coastline from its own style.load.
  const coastWanted = mode === "wind" ? layers.wind.field : mode === "waves" ? layers.waves.field : false;
  useEffect(() => {
    coastRef.current = coastWanted;
    if (map) showCoastline(map, coastWanted);
  }, [map, coastWanted]);

  // --- group bloom (2026-12-04) ------------------------------------------------------
  // A tap on a group flies in until its spots stand apart; meanwhile the group
  // stays one disc, then the spots travel out of it (clusterBloom.ts). Names
  // keep out of the way while the camera moves on its own and fade back after.
  const bloomRun = useRef(0);
  const bloomer = useRef<ClusterBloom | null>(null);
  useEffect(() => {
    if (!map || !bloomRef.current) return;
    const bloom = new ClusterBloom(bloomRef.current, map);
    bloomer.current = bloom;
    return () => { bloom.clear(); bloomer.current = null; };
  }, [map]);
  const holdSpots = useCallback((held: ReadonlySet<string> | null) => {
    spotStateRef.current = { ...spotStateRef.current, held };
    if (map) updateSpotLayers(map, spotStateRef.current, { held: true });
  }, [map]);
  /** Ends a running bloom at once: the map shows every spot and name again. */
  const endBloom = useCallback(() => {
    bloomRun.current += 1;
    bloomer.current?.clear();
    if (spotStateRef.current.held) holdSpots(null);
    if (map) showSpotNames(map, true);
  }, [map, holdSpots]);
  // A hand on the map (drag, pinch, wheel) ends a bloom in progress.
  useEffect(() => {
    if (!map) return;
    const onMoveStart = (event: { originalEvent?: unknown }) => { if (event.originalEvent && bloomRun.current && spotStateRef.current.held) endBloom(); };
    map.on("movestart", onMoveStart);
    return () => { map.off("movestart", onMoveStart); };
  }, [map, endBloom]);

  const selectSpot = useCallback((spot: Spot) => {
    setSelection({ kind: "spot", id: spot.id });
    if (map && spot.coords) {
      endBloom();
      const center: [number, number] = [spot.coords[1], spot.coords[0]];
      // A tap on a spot always zooms in to it (2026-11-28). Wind/Wellen open
      // the forecast strip, so the spot sits a little higher. Close to the
      // beach (N05, 2026-12-22), seen straight from above (2026-12-25).
      const zoom = Math.max(map.getZoom(), SPOT_CLOSE_ZOOM);
      // On Spots the card stands above the spot, so the spot sits a little
      // below the middle (2026-12-25; before 200px up for the bottom bar).
      const padding = minimal ? { bottom: 0, top: 0, left: 0, right: 0 } : mode === "spots" ? { bottom: 40, top: 160, left: 0, right: 0 } : { bottom: 260, top: 0, left: 0, right: 0 };
      const duration = reducedMotion() ? 0 : undefined;
      // Before any listener: this jump ends at once with its own "moveend".
      padInPlace(map, padding);
      // Other names step back during the flight and fade in once it lands;
      // the chosen spot keeps its own (2026-12-04).
      if (duration !== 0) {
        showSpotNames(map, false);
        const run = bloomRun.current;
        map.once("moveend", () => { if (run === bloomRun.current) showSpotNames(map, true); });
      }
      // Straight and calm onto a spot in view (2026-12-27); one out of view
      // is flown to.
      zoomStraight(map, center, zoom, { duration });
    }
  }, [map, mode, minimal, endBloom]);

  const zoomToCluster = useCallback(async (mark: Extract<SpotMark, { kind: "cluster" }>) => {
    if (!map) return;
    endBloom();
    const run = bloomRun.current;
    const leaves = await clusterLeaves(map, mark.clusterId).catch(() => []);
    if (run !== bloomRun.current) return;
    const canvas = map.getCanvas();
    const focus = clusterFocus({
      points: leaves.map((leaf) => map.project(leaf.lngLat)),
      zoom: map.getZoom(),
      maxZoom: MAX_ZOOM,
      // As close as a tap on one spot (2026-12-06), all of the group in view.
      closeZoom: Math.max(map.getZoom(), toCanvasZoom(SPOT_FOCUS_ZOOM) + 1),
      view: { width: canvas.clientWidth, height: canvas.clientHeight },
      padding: 64,
    });
    const center = leaves.length ? map.unproject([focus.center.x, focus.center.y]) : mark.lngLat;
    const bloom = bloomer.current;
    if (reducedMotion() || !bloom || !leaves.length) {
      map.jumpTo({ center, zoom: focus.zoom });
      return;
    }
    showSpotNames(map, false);
    const held = new Set(leaves.map((leaf) => leaf.spotId));
    holdSpots(held);
    bloom.hold(mark.lngLat, mark.count);
    // On landing — or after the flight's time, should the camera have had
    // nowhere to go (a group at the deepest zoom) and never moved.
    let landed = false;
    const land = async () => {
      if (landed || run !== bloomRun.current) return;
      landed = true;
      map.off("moveend", land);
      await whenSpotsReady(map);
      if (run !== bloomRun.current) return;
      await bloom.open(heldMarks(map));
      if (run !== bloomRun.current) return;
      // Hand the spots back to the map; the overlay stays until the map draws
      // them and its own short symbol fade has run, so nothing blinks.
      holdSpots(null);
      await whenSpotsDrawn(map, held);
      window.setTimeout(() => {
        if (run !== bloomRun.current) return;
        bloom.clear();
        showSpotNames(map, true);
      }, 200);
    };
    // Listen only after starting: easeTo first stops any running camera
    // move, and that move's own "moveend" must not count as landing.
    const flight = straightZoomDuration(map.getZoom(), focus.zoom);
    zoomStraight(map, center, focus.zoom, { duration: flight });
    map.on("moveend", land);
    window.setTimeout(() => void land(), flight + 300);
  }, [map, endBloom, holdSpots]);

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
  }, []);
  useEffect(() => { if (!view.depths) setDepthTap(null); }, [view.depths]);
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
      setLayersOpen(false);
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
  }, [map, selection, mode, spots, selectSpot, zoomToCluster, dismissPlace, askDepth]);

  // --- the selected place's forecast (wind/waves) ----------------------------------
  const weatherMode = mode !== "spots";
  const selectedPoint = selection?.kind === "point" ? selection : null;
  const { data: spotForecast, loading: spotForecastLoading } = useSpotForecast(weatherMode && selectedSpot ? selectedSpot.id : undefined);
  const pointForecast = usePointForecast(weatherMode && selectedPoint ? selectedPoint : null);
  const tileForecast = selectedSpot ? spotForecast : selectedPoint ? pointForecast.forecast : null;
  const tileLoading = selectedSpot ? spotForecastLoading : pointForecast.loading;
  const tileSource = selectedSpot ? spotSourceLabel(spotForecast?.generated_at) : pointForecast.source;
  // The forecast as the strip draws it: one entry per hour (map clock ms).
  const tileHours = useMemo(() => {
    if (!tileForecast) return undefined;
    const byHour = new Map<number, TileHour>();
    for (const day of tileForecast.days) for (const hour of day.hours) {
      const at = Date.parse(hour.utcKey);
      if (at % HOUR_MS !== 0) continue;
      // Same readings as the Daten tab (lib/waveReading): the total wave's
      // height, period and direction, never borrowed from a partition.
      byHour.set(at, { wind: hour.wind, gust: hour.gust, windFrom: hour.dir, wave: headlineWaveM(hour), period: headlineWavePeriodS(hour), waveFrom: headlineWaveFromDeg(hour) });
    }
    return byHour.size ? byHour : undefined;
  }, [tileForecast]);

  // --- search, locate, list ----------------------------------------------------
  const resolvePlace = (picked: WhereSelection | null, text: string) => {
    if (!map) return;
    const needle = text.trim().toLowerCase();
    const spot = picked?.kind === "spot" && picked.id
      ? spots.find((candidate) => candidate.id === picked.id)
      : !picked && needle ? spots.find((candidate) => candidate.name.toLowerCase() === needle) : undefined;
    if (spot?.coords) { selectSpot(spot); return; }
    const region = picked?.kind === "region" && picked.id
      ? regions?.find((candidate) => candidate.id === picked.id)
      : !picked && needle ? regions?.find((candidate) => candidate.name.toLowerCase() === needle) : undefined;
    if (region?.center) zoomStraight(map, [region.center.lon, region.center.lat], toCanvasZoom(REGION_FOCUS_ZOOM));
  };

  const [user, setUser] = useState<[number, number] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const online = useOnline();
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(null), 3200); return () => window.clearTimeout(timer); }, [notice]);
  const zoomBy = (delta: number) => {
    if (!map) return;
    const duration = reducedMotion() ? 0 : 300;
    if (delta > 0) map.zoomIn({ duration }); else map.zoomOut({ duration });
  };
  const locate = () => {
    if (!navigator.geolocation) { setNotice(t("map.noGeolocation")); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const at: [number, number] = [position.coords.longitude, position.coords.latitude];
        setUser(at);
        if (map) zoomStraight(map, at, Math.max(map.getZoom(), toCanvasZoom(9)));
      },
      () => setNotice(t("map.locationUnavailable")),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300_000 },
    );
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setLayersOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The island docks onto the forecast strip on Wind/Wellen and drops back
  // to the bottom as the pill on Spots (2026-12-22). Between Spots and the
  // weather the strip morphs out of the pill and back (M1, 2026-12-25,
  // dockMorph); otherwise the island slides with the strip as it grows.
  const dockRef = useRef<HTMLDivElement>(null);
  const dockSnapshot = useRef<DockSnapshot | null>(null);
  const stopMorph = useRef<() => void>(() => {});
  const hasForecast = Boolean(tileHours);
  const hasSelection = Boolean(selection);
  const docked = mode !== "spots";
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock) return;
    stopMorph.current();
    stopMorph.current = () => {};
    const now = snapshotDock(dock, docked);
    const before = dockSnapshot.current;
    dockSnapshot.current = now;
    if (!before || !now || reducedMotion()) return;
    stopMorph.current = playDockMorph(dock, before, now);
  }, [docked, mode, hasForecast, hasSelection]);
  // The dock's height, for the sources line on a phone, which sits above the time strip there (public-map.css).
  useEffect(() => {
    const dock = dockRef.current, root = rootRef.current;
    if (!dock || !root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => root.style.setProperty("--pm-dock-h", `${Math.round(dock.getBoundingClientRect().height)}px`));
    observer.observe(dock);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const remember = () => { if (dockRef.current) dockSnapshot.current = snapshotDock(dockRef.current, dockSnapshot.current?.docked ?? false); };
    window.addEventListener("resize", remember);
    return () => { window.removeEventListener("resize", remember); stopMorph.current(); };
  }, []);

  // --- render ---------------------------------------------------------------------------
  const fieldOn = mode === "wind" ? layers.wind.field : mode === "waves" ? layers.waves.field : false;
  const unavailable = mode !== "spots" && !manifest && manifestState.status !== "loading";
  const weather = mode !== "spots";
  const calloutOpen = !minimal && mode === "spots" && Boolean(selectedSpot);
  // Which weather layers are switched on, for tests and debugging: since
  // stage 2 they are layers inside the map, not elements on the page.
  const drawnLayers = (mode === "wind"
    ? [layers.wind.field && "field", reducedMotion() ? "arrows" : layers.wind.display]
    : mode === "waves" ? [layers.waves.field && "field", layers.waves.arrows && "arrows"] : []).filter(Boolean).join(" ");

  // Embedded in a page (landing, results, region) the map is a section of
  // that page with its own sub-heading; only the full-screen /map is the
  // page's main landmark with its h1 (2026-12-02: before, an embedded map
  // added a second <main> and <h1>).
  const Root = embedded ? "section" : "main";
  const Title = embedded ? "h2" : "h1";

  return (
    <Root ref={rootRef} data-island-frame data-lenis-prevent={embedded ? undefined : ""} className={`swd-pm${embedded ? " is-embedded" : ""} ${theme === "dark" ? "is-dark" : "sw-theme-light"} is-${mode} is-ground-${view.ground}${view.globe ? " is-globe" : ""}${weather ? " has-tile" : ""}${placeOpen ? " has-place" : ""}`} aria-labelledby="swd-pm-title">
      <Title id="swd-pm-title" className="sr-only">{t("map.title")}</Title>
      {/* The map surface is named per mode and says how to use it without a
          pointer (carried over from the retired MapView, main 2d9d172f). */}
      <p id="public-map-help" className="sr-only">
        {t("map.help")}
      </p>
      <div
        ref={groundRef}
        className="swd-pm-ground"
        // A named surface needs a role, also before (or without) WebGL —
        // axe flagged the bare labelled div in Firefox (2026-11-28).
        role="region"
        aria-label={mode === "spots" ? t("map.spotMap") : mode === "waves" ? t("map.waveMap") : t("map.windMap")}
        aria-describedby="public-map-help"
        data-map-ready={map ? "true" : undefined}
        data-layers={drawnLayers}
        data-tilted={camera.tilted ? "true" : undefined}
        data-bearing={camera.bearing}
      />
      <div ref={maskRef} className="swd-pm-mask" aria-hidden="true" />
      {depthTap && (
        <div ref={depthPillRef} className="swd-pm-depth" role="status">
          <span className="swd-pm-depth-pill">
            <strong>{t("map.depthAt", { depth: depthTap.depth >= 100 ? Math.round(depthTap.depth / 10) * 10 : Math.round(depthTap.depth) })}</strong>
            <span>{t("map.depthModel")}</span>
          </span>
        </div>
      )}
      <div ref={bloomRef} className="swd-pm-bloom" aria-hidden="true" />

      {map && (
        <SpotKeyList map={map} spots={spots} selectedId={selectedSpot?.id} originsMixed={originsMixed} onSpot={selectSpot} onCluster={(mark) => void zoomToCluster(mark)} />
      )}
      {map && <MapPins map={map} user={user} tapped={selectedPoint} />}
      {/* The tapped spot's card sits on the spot (2026-12-25, variant 1); on
          Wind/Wellen the forecast strip carries the way to the spot. */}
      {map && calloutOpen && selectedSpot && (
        <SpotCallout
          map={map}
          spot={selectedSpot}
          editorial={originsMixed && selectedSpot.origin !== "community"}
          meta={[selectedSpot.regionName ?? selectedSpot.region, countryName(selectedSpot.regionCountry ?? undefined)].filter(Boolean).join(" · ")}
          href={spotPath(selectedSpot)}
        />
      )}

      {!embedded && <button type="button" className="back-glyph swd-pm-back" aria-label={t("map.back")} onClick={goBack}><ChevronLeftIcon className="text-title" /></button>}
      {!embedded && <MapSearch onResolve={resolvePlace} />}

      {(mapError || unavailable || (spotsError && !spots.length)) && (
        <div className="swd-pm-message" role="alert">
          <strong className="text-ui font-semibold text-ink">
            {spotsError && !spots.length ? t("map.spotsFailed") : mapError ? t("map.dataMissing") : manifestState.status === "offline" ? t("map.offline") : t("map.notYet", { map: mode === "waves" ? t("map.waveMap") : t("map.windMap") })}
          </strong>
          <p className="text-caption text-muted">{spotsError && !spots.length ? t("map.checkConnection") : mapError ?? ("message" in manifestState ? manifestState.message : t("map.preparing"))}</p>
          <button type="button" className="text-caption font-semibold text-accent" onClick={() => { setMapError(null); if (spotsError) reloadSpots(); reloadManifest(); }}>{t("map.retry")}</button>
        </div>
      )}
      {notice ? <p className="swd-pm-notice text-caption" role="status">{notice}</p>
        : !online && <p className="swd-pm-notice text-caption" role="status">{fieldLoadedAt.current ? t("map.offlineStamp", { at: new Intl.DateTimeFormat(intlLocale(), { hour: "2-digit", minute: "2-digit" }).format(fieldLoadedAt.current) }) : t("map.offline")}</p>}
      {/* The sources of what is shown, short, bottom left (2026-12-28; before behind a "!" in Ebenen); the full text is on Daten & Fragen. */}
      {!minimal && (
        <Link className="swd-pm-credit text-micro" to={`/fragen#${HELP_ANCHOR.mapSources}`} aria-label={t("map.creditLink")} title={t("map.creditLink")}>
          {view.ground === "satellite" ? t("map.creditSatellite") : ""}
          {view.depths || view.ground === "seafloor" ? t("map.creditHeights") + t("map.creditDepth") : ""}
          {t("map.creditMap")}
        </Link>
      )}

      <div ref={dockRef} className="swd-pm-dock">
        <MapIsland<ExplorerMode>
          className={weather ? "is-docked" : ""}
          label={t("map.controls")}
          touchZoom={Boolean(embedded)}
          // A map opened from a spot (`toggle=0`) offers the weather only;
          // one tab is no choice, so the Spots-only map shows no toggle.
          toggle={spotsOnly ? undefined : {
            label: t("map.mode"),
            value: mode,
            onChange: setMode,
            options: MODES.filter((option) => !weatherOnly || option.id !== "spots").map((option) => ({ id: option.id, label: option.label(), icon: <option.Icon /> })),
          }}
          // Plus/minus (2026-12-02): without them a page-embedded map only
          // zoomed with Ctrl/⌘ + wheel. Touch-only full-screen maps pinch.
          zoom={{ onIn: () => zoomBy(1), onOut: () => zoomBy(-1), inLabel: t("locator.zoomIn"), outLabel: t("locator.zoomOut"), disabled: !map }}
          actions={<IslandButton label={t("map.myLocation")} pressed={Boolean(user)} onClick={locate}><LocateGlyph filled={Boolean(user)} /></IslandButton>}
          layers={minimal ? undefined : {
            label: t("map.layers"),
            groupLabel: t("map.layers"),
            open: layersOpen,
            onOpenChange: setLayersOpen,
            content: (
              <>
                <IslandGrounds
                  label={t("map.baseMap")}
                  value={view.ground}
                  onChange={(ground) => { if (view.ground !== ground) applyView({ ...view, ground }); }}
                  options={[
                    { id: "satellite", label: t("map.satellite") },
                    { id: "seafloor", label: t("map.mapGround"), disabled: !camera.europe, title: t("map.europeOnly") },
                  ]}
                />
                <IslandDivider />
                <IslandSwitch id="swd-pm-layer-depths" label={t("map.depths")} checked={view.depths} disabled={!camera.europe && !view.depths} title={t("map.europeOnly")} onChange={(on) => applyView({ ...view, depths: on })} />
                <IslandSwitch id="swd-pm-layer-globe" label={t("map.globe")} checked={view.globe} onChange={(on) => applyView({ ...view, globe: on })} />
                <IslandSwitch id="swd-pm-layer-places" label={t("map.places")} checked={placesOn} onChange={setPlacesOn} />
                {weather && <>
                  {mode === "wind" ? (
                    <>
                      {/* The wind's colour (2026-12-28): over the map as a field, or on the streaks themselves. */}
                      <Segmented<"field" | "streaks">
                        className="swd-pm-segment w-full"
                        label={t("map.windColour")}
                        value={layers.wind.field ? "field" : "streaks"}
                        onChange={(key) => setLayers((current) => ({ ...current, wind: key === "field" ? { ...current.wind, field: true } : { field: false, display: "particles" } }))}
                        options={[
                          { id: "field", label: t("map.colourField") },
                          { id: "streaks", label: t("map.colouredParticles"), disabled: reducedMotion() },
                        ]}
                      />
                      <Segmented<"particles" | "arrows">
                        className="swd-pm-segment w-full"
                        label={t("map.drawWindAs")}
                        value={reducedMotion() ? "arrows" : layers.wind.display}
                        // Arrows carry no colour: with them the field comes back, or the wind would have none.
                        onChange={(key) => setLayers((current) => ({ ...current, wind: { field: key === "arrows" ? true : current.wind.field, display: key } }))}
                        options={[
                          { id: "particles", label: t("map.particles"), disabled: reducedMotion() },
                          { id: "arrows", label: t("map.arrows") },
                        ]}
                      />
                    </>
                  ) : (
                    <>
                      <IslandSwitch id="swd-pm-layer-field" label={t("map.colourField")} checked={fieldOn} onChange={(on) => setLayers((current) => ({ ...current, waves: { ...current.waves, field: on } }))} />
                      <IslandSwitch id="swd-pm-layer-arrows" label={t("map.arrowsDirection")} checked={layers.waves.arrows} onChange={(on) => setLayers((current) => ({ ...current, waves: { ...current.waves, arrows: on } }))} />
                      {components.length > 1 && (
                        <Segmented<WaveComponent>
                          className="swd-pm-segment w-full"
                          label={t("map.waveComponent")}
                          value={component}
                          onChange={setComponent}
                          options={components.map((key) => ({ id: key, label: { total: t("map.total"), swell: t("map.swell"), sea: t("map.windSea") }[key] }))}
                        />
                      )}
                    </>
                  )}
                  {mode === "wind" && reducedMotion() && <p className="text-caption text-muted">{t("map.reducedMotion")}</p>}
                </>}
              </>
            ),
          }}
        />
        {weather && (
          <ForecastTile
            hours={hours}
            value={fieldAt}
            nowAt={horizon?.nowAt}
            onChange={changeTime}
            spotHref={selectedSpot ? spotPath(selectedSpot, "daten") : undefined}
            spotName={selectedSpot?.name}
            loading={tileLoading && !tileHours}
            forecast={tileHours}
            source={tileSource}
            onClose={selection ? () => setSelection(null) : undefined}
            windUnit={units.wind}
            waveUnit={units.wave}
            focus={mode === "waves" ? "wave" : "wind"}
          />
        )}
      </div>
      {placeOpen && places.selected && (
        <PoiCarousel
          pois={places.row}
          selectedId={places.selected.id}
          onSelect={places.select}
          hrefFor={(poi) => placeUrl([poi.lat, poi.lon], { label: poi.name, address: poi.address })}
          unit={units.distance}
        />
      )}
    </Root>
  );
}
