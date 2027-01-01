import { useEffect, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import * as maplibregl from "maplibre-gl";
import type { Map as MapLibreMap } from "maplibre-gl";
import { t } from "i18next";
import { reportMapError } from "./mapErrors";
import { terrainSourceFor } from "../lib/mapCore";
import { hasSeafloor } from "../lib/mapTileSources";
import { getLenis } from "../lib/lenis";
import { allowsPrefetch } from "../lib/mapPrefetch";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import type { FieldViewportBounds } from "../weather-map/contracts";
import { TerrainFlowSource, terrainFlowBaseUrl } from "../weather-map/terrainFlow";
import { ArrowLayer } from "./ArrowLayer";
import { FieldLayer } from "./FieldLayer";
import { ParticleLayer } from "./ParticleLayer";
import { COARSE_FIELD_LEVEL } from "./framePacer";
import { WaterMaskLayer } from "./waterMask";
import { groundStyle, groundTilts, isLightTier, isSoftwareRendered, keepWeatherOnSurface, MAX_PITCH, NAMES_FROM, setGroundCamera, showCoastline, syncTerrain, terrainExaggeration, type GroundView } from "./mapStyle";
import { installMouseCamera } from "./mouseCamera";
import { installSpotLayers, updateSpotLayers, type SpotLayerState } from "./spotLayers";
import { addStaticSpotImages, drawSpotImagesOnDemand, ensureSelectedImage, NAME_FONT } from "./spotImages";
import { warmCoarserTiles } from "./tileWarmup";
import { MAX_ZOOM, toCanvasZoom, visibleBounds, type Layers } from "./mapHelpers";
import { TUNING } from "./mapTuning";
import { adoptPoster } from "./mapPoster";
import { markOnce, markSpotsDrawn, START_MARK } from "./startMarks";

/** The weather layers inside the map (stage 2, 2026-12-05), for the hooks that feed them. */
export interface WeatherLayers { field?: FieldLayer; particles?: ParticleLayer; arrows?: ArrowLayer; waterMask?: WaterMaskLayer }

export interface MapInstanceOptions {
  groundRef: RefObject<HTMLDivElement | null>;
  start: { center: [number, number]; zoom: number; pitch?: number; bearing?: number };
  viewRef: MutableRefObject<GroundView>;
  modeRef: MutableRefObject<ExplorerMode>;
  embeddedRef: MutableRefObject<boolean>;
  coastRef: MutableRefObject<boolean>;
  layersRef: MutableRefObject<WeatherLayers>;
  spotNamesRef: MutableRefObject<Map<string, string>>;
  spotStateRef: MutableRefObject<SpotLayerState>;
  setMapError: Dispatch<SetStateAction<string | null>>;
  setLayers: Dispatch<SetStateAction<Layers>>;
  setViewport: Dispatch<SetStateAction<{ center: [number, number]; bounds: FieldViewportBounds } | undefined>>;
}

/**
 * The one MapLibre map of /map (option 43, split out of PublicMap.tsx on
 * 2026-12-29): created once, with the weather layers, the spot layers and
 * the terrain installed on every style load, torn down on unmount.
 */
export function useMapInstance(options: MapInstanceOptions) {
  const [map, setMap] = useState<MapLibreMap | null>(null);
  /** Tilt and compass of the view, for tests and debugging. */
  const [camera, setCamera] = useState({ tilted: false, bearing: 0, europe: true });
  const { groundRef, start: startCamera, viewRef, modeRef, embeddedRef, coastRef, layersRef, spotNamesRef, spotStateRef, setMapError, setLayers, setViewport } = options;

  useEffect(() => {
    if (!groundRef.current) return;
    let ground: MapLibreMap;
    // Tilt and compass from the link (option 36); a flat ground levels them below.
    const camera = { center: startCamera.center, zoom: toCanvasZoom(startCamera.zoom), pitch: startCamera.pitch ?? 0, bearing: startCamera.bearing ?? 0 };
    try {
      ground = new maplibregl.Map({
        container: groundRef.current, style: groundStyle(viewRef.current), ...camera,
        // Tilting and turning (2026-12-26 tilt, 2026-12-27 turning too): two
        // fingers on a phone, right-click and drag on a computer, on
        // Meeresboden only (setGroundCamera). Not inside a page.
        minZoom: viewRef.current.globe ? 0.6 : 1.5, maxZoom: MAX_ZOOM, attributionControl: false,
        dragRotate: !embeddedRef.current, pitchWithRotate: !embeddedRef.current,
        maxPitch: embeddedRef.current || !groundTilts(viewRef.current) ? 0 : MAX_PITCH,
        // Names fade in and out as they win or lose their place (2026-12-02;
        // before 0, so labels blinked on every zoom step).
        touchPitch: !embeddedRef.current, renderWorldCopies: false, fadeDuration: TUNING.labelFadeMs.value,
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
    // The water mask (white = sea) that cuts the wave colour at the real
    // coastline: a pass of this map since 2026-12-28 (waterMask.ts, option
    // 2), drawn only on the wave map. Before, a hidden second map.
    const waterMask = new WaterMaskLayer(ground, () => modeRef.current === "waves");
    layersRef.current.waterMask = waterMask;
    // The weather layers, between the ground and the names (stage 2,
    // 2026-12-05). Since 2026-12-28 a ground switch keeps the style; a style
    // load (the start, a reload after a lost context) still needs them put in.
    const installWeather = () => {
      const { field, particles, arrows } = layersRef.current;
      if (!ground.getLayer(NAMES_FROM)) return;
      for (const layer of [waterMask, field, particles, arrows]) if (layer && !ground.getLayer(layer.id)) ground.addLayer(layer, NAMES_FROM);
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
          markSpotsDrawn(ground, spotStateRef.current.spots.length);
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
    // Tilted, the ground stands on real terrain; flat it carries none.
    const software = () => isSoftwareRendered(ground);
    const keepTerrain = () => {
      const { ground: chosen } = viewRef.current;
      syncTerrain(ground, ground.getPitch() > 0.5, software(), terrainExaggeration(chosen), terrainSourceFor(chosen));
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
    // The ground's first tiles are on screen (option 12).
    ground.once("load", () => markOnce(START_MARK.ground));
    // The boot picture from app.html stays under the see-through map until
    // the map's own first view is complete (mapPoster.ts).
    const endPoster = adoptPoster(ground);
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
        // The load governor (option 10): fewer streaks first, then coarser
        // sheltered field tiles; the level shows on the map for tests.
        particles.setLoadListener((level) => {
          field.setCoarse(level >= COARSE_FIELD_LEVEL);
          ground.getContainer().dataset.load = String(level);
        });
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
    const resize = new ResizeObserver(() => requestAnimationFrame(() => ground.resize()));
    resize.observe(groundRef.current);
    // Coarser tiles are fetched ahead while the map idles, so zooming out
    // finds them in the cache (2026-12-02): land detail and the imagery a
    // few levels (2026-12-21).
    const stopWarming = warmCoarserTiles(ground, [
      { id: "base", levels: 4, budget: 80 },
      { id: "imagery", levels: 3 },
    ], allowsPrefetch);
    return () => {
      endPoster();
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
      layersRef.current = {};
      // MapLibre frees the map's WebGL context on remove.
      ground.remove();
      setMap(null);
    };
    // Created once: everything it reads later goes through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { map, camera };
}
