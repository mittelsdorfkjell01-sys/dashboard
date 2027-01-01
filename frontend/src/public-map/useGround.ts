import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import { endPosterBoot } from "./mapPoster";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Houses3D } from "../lib/buildings/houses3d";
import { attachHousesLazy } from "../lib/buildings/lazyHouses";
import { swapGround } from "../lib/groundSwap";
import { followImageryZoom, type ImageryZoom } from "../lib/imageryZoom";
import { terrainSourceFor } from "../lib/mapCore";
import { updateFieldUrl } from "../weather-map/fieldUrlState";
import { inkFor, MAX_ZOOM } from "./mapHelpers";
import { groundTilts, housesAnchors, isLightTier, isSoftwareRendered, setGroundCamera, showCoastline, showGround, syncTerrain, terrainExaggeration, type GroundView } from "./mapStyle";
import { updateSpotLayers, type SpotLayerState } from "./spotLayers";
import type { WeatherLayers } from "./useMapInstance";

/**
 * The ground under /map (option 43, split out of PublicMap.tsx on
 * 2026-12-29): Satellit or Meeresboden, flat or a globe, the depths, the 3D
 * houses, the imagery's zoom limit and the coastline over a colour field.
 */
export function useGround(options: {
  map: MapLibreMap | null;
  /** The chosen ground, owned by the page: the map starts on it. */
  viewRef: MutableRefObject<GroundView>;
  setView: Dispatch<SetStateAction<GroundView>>;
  writesUrl: () => boolean;
  embeddedRef: MutableRefObject<boolean>;
  rootRef: RefObject<HTMLElement | null>;
  groundRef: RefObject<HTMLDivElement | null>;
  layersRef: MutableRefObject<WeatherLayers>;
  spotStateRef: MutableRefObject<SpotLayerState>;
  coastRef: MutableRefObject<boolean>;
  /** A colour field is drawn, so the coastline goes over it. */
  coastWanted: boolean;
}) {
  const { map, viewRef, setView, writesUrl, embeddedRef, rootRef, groundRef, layersRef, spotStateRef, coastRef, coastWanted } = options;
  const writesUrlRef = useRef(writesUrl);
  writesUrlRef.current = writesUrl;

  // 3D houses on Meeresboden from zoom 15 (Gelände is gone since 2026-12-28), and the streaks
  // flowing round them (2026-12-27, docs/buildings-3d.md). Not inside a page.
  const housesRef = useRef<Houses3D | null>(null);
  useEffect(() => {
    // No houses without a GPU (light tier, option 7).
    if (!map || embeddedRef.current || isLightTier(map)) return;
    const houses = attachHousesLazy(map, {
      wanted: () => groundTilts(viewRef.current),
      flatLayer: () => housesAnchors(viewRef.current.ground).flat,
      beforeLayer: () => housesAnchors(viewRef.current.ground).before,
      onField: (field) => { layersRef.current.particles?.setHouses(field); map.triggerRepaint(); },
      onHouses: (count) => { if (groundRef.current) groundRef.current.dataset.houses = String(count); },
    });
    housesRef.current = houses;
    return () => { houses.remove(); housesRef.current = null; layersRef.current.particles?.setHouses(null); };
  }, [map, viewRef, embeddedRef, groundRef, layersRef]);

  // Satellit zooms only as deep as Esri has pictures where the map looks.
  const imageryZoomRef = useRef<ImageryZoom | null>(null);
  useEffect(() => {
    if (!map) return;
    const follow = followImageryZoom(map, { maxZoom: MAX_ZOOM, active: () => viewRef.current.ground === "satellite" });
    imageryZoomRef.current = follow;
    return () => { follow.dispose(); imageryZoomRef.current = null; };
  }, [map, viewRef]);

  /** The 3D view left for a flat one (Satellit, the globe), taken up again
   *  on the way back to Meeresboden (2026-12-28: "man soll einfach in der
   *  3D-Sicht bleiben"; before, the way back landed flat). */
  const leftTiltRef = useRef<{ pitch: number; bearing: number } | null>(null);

  // Satellit / Meeresboden and the globe, in place since 2026-12-28 (the
  // shared core, lib/mapCore.ts): the chosen ground's layers shown, the
  // projection set; the weather, coastline and spot layers stay. Before, a
  // new style each time, which dropped and re-added every custom layer.
  // The globe keeps the zoom (2026-12-27).
  const restyle = useCallback((next: GroundView, previous: GroundView) => {
    if (!map) return;
    // Only the depths: their layers are in every style, a flip is enough.
    if (next.ground === previous.ground && next.globe === previous.globe) {
      // Only the chosen ground's depth layers: both grounds share the style.
      if (next.depths !== previous.depths) showGround(map, next);
      return;
    }
    // The camera first, on the style still in place: Satellit and the globe
    // stay flat and north-up, so a tilted or turned view levels out under the
    // still of the old ground and the new one wipes in already flat
    // (2026-12-27). Back on Meeresboden the 3D view comes back as it was.
    // (Done after the old setStyle, the levelling dropped the terrain of a
    // style still loading and the still of the old ground stayed, 2026-12-28.)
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
    }
    spotStateRef.current = { ...spotStateRef.current, ink: inkFor(next.ground) };
    showGround(map, next);
    updateSpotLayers(map, spotStateRef.current, { ink: true });
    if (next.globe !== previous.globe) {
      map.setProjection({ type: next.globe ? "globe" : "mercator" });
      // The zoom stays as it is (2026-12-27: "bei der gleichen Zoom-Stärke
      // bleiben"); before, the globe flew out to 1.6 and the flat map in to 4.
      map.setMinZoom(next.globe ? 0.6 : 1.5);
    }
    // Each ground stands on its own heights when tilted.
    syncTerrain(map, map.getPitch() > 0.5, isSoftwareRendered(map), terrainExaggeration(next.ground), terrainSourceFor(next.ground));
    imageryZoomRef.current?.refresh();
    housesRef.current?.refresh();
  }, [map, embeddedRef, spotStateRef]);
  const applyView = useCallback((next: GroundView) => {
    const previous = viewRef.current;
    // The boot picture is Satellit, flat (mapPoster.ts).
    if (next.ground !== previous.ground || next.globe !== previous.globe) endPosterBoot();
    setView(next);
    viewRef.current = next;
    // The look goes into the link (option 36).
    if (writesUrlRef.current()) updateFieldUrl({ ground: next.ground, globe: next.globe, depths: next.depths });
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
  }, [map, restyle, rootRef, viewRef, setView]);

  // A style still loading gets the coastline from its own style.load.
  useEffect(() => {
    coastRef.current = coastWanted;
    if (map) showCoastline(map, coastWanted);
  }, [map, coastWanted, coastRef]);

  return applyView;
}
