import type { Map as MapLibreMap } from "maplibre-gl";
import type { Houses3D, HousesOptions } from "./houses3d";

/** Houses draw from zoom 15 (houses3d.ts HOUSES_MIN_ZOOM); their code loads two levels earlier. */
const PRELOAD_ZOOM = 13;

/**
 * The 3D houses with their code loaded on demand (option 13, 2026-12-29):
 * houses3d.ts with its tile and height modules loads once the map comes
 * within two zoom levels of the houses and houses are wanted — so a look at
 * the coast never fetches it, and close in the houses are there in time.
 * Same controller as `attachHouses` (refresh, remove).
 */
export function attachHousesLazy(map: MapLibreMap, options: HousesOptions): Houses3D {
  let houses: Houses3D | null = null;
  let loading = false;
  let removed = false;
  const check = () => {
    if (houses || loading || removed || map.getZoom() < PRELOAD_ZOOM || !options.wanted()) return;
    loading = true;
    void import("./houses3d").then(({ attachHouses }) => {
      if (removed) return;
      houses = attachHouses(map, options);
      map.off("zoomend", check);
      // Attached late, after the style loaded: no "styledata" comes for it
      // (a ground switch keeps the style), so it starts here.
      houses.refresh();
    }).catch(() => undefined).finally(() => { loading = false; });
  };
  map.on("zoomend", check);
  check();
  return {
    refresh() { if (houses) houses.refresh(); else check(); },
    remove() { removed = true; map.off("zoomend", check); houses?.remove(); houses = null; },
  };
}
