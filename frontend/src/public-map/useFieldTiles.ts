import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Spot } from "../lib/types";
import { allowsPrefetch } from "../lib/mapPrefetch";
import type { FieldSource } from "../weather-map/FieldSource";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import type { FieldViewportBounds } from "../weather-map/contracts";
import { updateFieldUrl, type ExplorerMode } from "../weather-map/fieldUrlState";
import type { ArrowTransition } from "./ArrowLayer";
import { tilesForComponent, tilesForWind, type WaveComponent } from "./fieldSample";
import { reportMapError } from "./mapErrors";
import { coversView, reducedMotion, tileCol, tileRow, tilesAre, toSharedZoom, visibleBounds, widen, type Layers } from "./mapHelpers";
import { updateSpotLayers, type SpotLayerState } from "./spotLayers";
import { sameTones, spotTones } from "./spotTones";
import { useLiveTones } from "./useLiveTones";
import type { WeatherLayers } from "./useMapInstance";

/**
 * The field tiles for the clock hour and the view (option 43, split out of
 * PublicMap.tsx on 2026-12-29): loads and prefetches them, hands them to the
 * weather layers and colours the spots from them.
 */
export function useFieldTiles(options: {
  map: MapLibreMap | null;
  mode: ExplorerMode;
  product: "wind" | "waves";
  layers: Layers;
  component: WaveComponent;
  source: FieldSource | null;
  fieldAt?: number;
  hours: number[];
  spots: Spot[];
  /** Live point tones stand in while no field is published. */
  liveTonesWanted: boolean;
  layersRef: MutableRefObject<WeatherLayers>;
  spotStateRef: MutableRefObject<SpotLayerState>;
  transitionRef: MutableRefObject<ArrowTransition>;
  setMapError: Dispatch<SetStateAction<string | null>>;
  setViewport: Dispatch<SetStateAction<{ center: [number, number]; bounds: FieldViewportBounds } | undefined>>;
  writesUrl: () => boolean;
}) {
  const { map, mode, product, layers, component, source, fieldAt, hours, spots, liveTonesWanted, layersRef, spotStateRef, transitionRef, setMapError, setViewport, writesUrl } = options;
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
  }, [mode, product, layers, component, layersRef]);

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
  }, [map, product, spotStateRef]);
  // Without a public field the colours come from the spots' point
  // forecasts (user decision 2026-12-26); the field takes over once it is live.
  const liveToneMap = useLiveTones(map, spots, product, liveTonesWanted);
  useEffect(() => {
    if (!map || source || !liveToneMap.size) return;
    const current = spotStateRef.current.tones;
    if (current && sameTones(current, liveToneMap)) return;
    spotStateRef.current = { ...spotStateRef.current, tones: liveToneMap };
    updateSpotLayers(map, spotStateRef.current, { spots: true });
  }, [map, source, liveToneMap, spotStateRef]);
  useEffect(() => { paintRef.current(); }, [layers, component, mode, product, map, source]);
  useEffect(() => () => requestRef.current?.abort(), []);

  useEffect(() => {
    if (!map) return;
    const onMoveEnd = () => {
      const center = map.getCenter();
      setViewport({ center: [center.lng, center.lat], bounds: visibleBounds(map) });
      if (writesUrl()) updateFieldUrl({ mode, center: [center.lng, center.lat], zoom: toSharedZoom(map.getZoom()), pitch: map.getPitch(), bearing: map.getBearing(), validAt: undefined, model: undefined });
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
    // writesUrl reads refs only; the listeners follow mode, source and hour.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, mode, source, fieldAt]);

  return { tilesRef, updateTonesRef, fieldLoadedAt };
}
