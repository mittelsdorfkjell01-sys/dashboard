import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Spot } from "../lib/types";
import { padInPlace, straightZoomDuration, zoomStraight } from "../lib/straightZoom";
import { SPOT_FOCUS_ZOOM } from "../weather-map/camera";
import { updateFieldUrl, type ExplorerMode } from "../weather-map/fieldUrlState";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import { ClusterBloom } from "./clusterBloom";
import { clusterFocus } from "./clusterFocus";
import { MAX_ZOOM, reducedMotion, SPOT_CLOSE_ZOOM, toCanvasZoom, type Selection } from "./mapHelpers";
import { ensureSelectedImage } from "./spotImages";
import { clusterLeaves, heldMarks, showSpotNames, updateSpotLayers, whenSpotsDrawn, whenSpotsReady, type SpotLayerState, type SpotMark } from "./spotLayers";
import { useMapPlaces } from "./useMapPlaces";
import { markSpotsDrawn } from "./startMarks";

/**
 * What is chosen on /map (option 43, split out of PublicMap.tsx on
 * 2026-12-29): a spot or a tapped point, the places around, the spot layers
 * kept in step, and the flights onto a spot or into a group (the bloom).
 */
export function useSpotSelection(options: {
  map: MapLibreMap | null;
  spots: Spot[];
  mode: ExplorerMode;
  minimal: boolean;
  originsMixed: boolean;
  /** The choice the link carries (option 36). */
  initial: Selection | null;
  writesUrl: () => boolean;
  bloomRef: RefObject<HTMLDivElement | null>;
  spotStateRef: MutableRefObject<SpotLayerState>;
  spotNamesRef: MutableRefObject<Map<string, string>>;
  tilesRef: MutableRefObject<DecodedFieldTile[]>;
  updateTonesRef: MutableRefObject<(tiles: DecodedFieldTile[]) => void>;
  onSpotSelect?: (spot: Spot | null) => void;
}) {
  const { map, spots, mode, minimal, originsMixed, initial, writesUrl, bloomRef, spotStateRef, spotNamesRef, tilesRef, updateTonesRef, onSpotSelect } = options;
  const [selection, setSelection] = useState<Selection | null>(initial);
  // The choice goes into the link (option 36): back and reload bring it back.
  const writesUrlRef = useRef(writesUrl);
  writesUrlRef.current = writesUrl;
  const firstSelection = useRef(true);
  useEffect(() => {
    if (firstSelection.current) { firstSelection.current = false; return; }
    if (!writesUrlRef.current()) return;
    updateFieldUrl({ spot: selection?.kind === "spot" ? selection.id : undefined, point: selection?.kind === "point" ? [selection.lng, selection.lat] : undefined });
  }, [selection]);
  // "Orte" (2026-12-26): the spot page's places around the spots in view.
  const [placesOn, setPlacesOn] = useState(false);
  const places = useMapPlaces(map, spots, placesOn && !minimal, () => setSelection(null));
  const placeOpen = Boolean(places.selected && places.row.length > 0);
  const clearPlace = places.clear;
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
    if (map) markSpotsDrawn(map, spots.length);
    if (map) updateTonesRef.current(tilesRef.current);
  }, [map, spots, originsMixed, spotNamesRef, spotStateRef, tilesRef, updateTonesRef]);
  useEffect(() => {
    spotStateRef.current = { ...spotStateRef.current, spotsMode: mode === "spots", callout: mode === "spots" && !minimal };
    if (map) updateSpotLayers(map, spotStateRef.current, { mode: true });
  }, [map, mode, minimal, spotStateRef]);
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
  }, [map, selectedSpot, spotStateRef]);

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
  }, [map, bloomRef]);
  const holdSpots = useCallback((held: ReadonlySet<string> | null) => {
    spotStateRef.current = { ...spotStateRef.current, held };
    if (map) updateSpotLayers(map, spotStateRef.current, { held: true });
  }, [map, spotStateRef]);
  /** Ends a running bloom at once: the map shows every spot and name again. */
  const endBloom = useCallback(() => {
    bloomRun.current += 1;
    bloomer.current?.clear();
    if (spotStateRef.current.held) holdSpots(null);
    if (map) showSpotNames(map, true);
  }, [map, holdSpots, spotStateRef]);
  // A hand on the map (drag, pinch, wheel) ends a bloom in progress.
  useEffect(() => {
    if (!map) return;
    const onMoveStart = (event: { originalEvent?: unknown }) => { if (event.originalEvent && bloomRun.current && spotStateRef.current.held) endBloom(); };
    map.on("movestart", onMoveStart);
    return () => { map.off("movestart", onMoveStart); };
  }, [map, endBloom, spotStateRef]);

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

  return { selection, setSelection, selectedSpot, places, placeOpen, placesOn, setPlacesOn, selectSpot, zoomToCluster };
}
