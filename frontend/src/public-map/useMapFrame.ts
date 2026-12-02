import { useEffect, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * A counter that bumps at most once per animation frame while the camera
 * moves or the map resizes. Only the overlays that follow the camera (spot
 * marks, the user and tap pins) subscribe to it — until 2026-12-02 the whole
 * PublicMap re-rendered on every frame of a pan or zoom, popovers, tile and
 * all, which is what stuttered on phones.
 */
export function useMapFrame(map: MapLibreMap | null): number {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    if (!map) return;
    let pending = 0;
    const bump = () => {
      if (pending) return;
      pending = requestAnimationFrame(() => { pending = 0; setFrame((value) => value + 1); });
    };
    map.on("move", bump);
    map.on("resize", bump);
    return () => {
      cancelAnimationFrame(pending);
      map.off("move", bump);
      map.off("resize", bump);
    };
  }, [map]);
  return frame;
}
