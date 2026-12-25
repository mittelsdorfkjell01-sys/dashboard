import { addProtocol } from "maplibre-gl";
import mlcontour from "maplibre-contour";
import { RELIEF_MAXZOOM, RELIEF_URL } from "./mapTileSources";

/**
 * Contour lines of the Gelände map (2026-12-25), drawn in the browser from
 * the same Mapterhorn relief the hillshade uses (maplibre-contour, in a
 * worker). No extra tile host: the plugin fetches the relief tiles itself.
 * Import once, before a map with `CONTOUR_TILES` is created; the style
 * modules do that for their maps.
 */
// `sparse`: Mapterhorn answers 404 over open sea. Without it a coastal
// contour tile failed as a whole when a neighbouring sea tile was missing;
// with it the missing neighbour is left out (and a missing tile is looked
// for a few levels coarser, down to `minzoom`).
const dem = new mlcontour.DemSource({
  url: RELIEF_URL, encoding: "terrarium", maxzoom: RELIEF_MAXZOOM, minzoom: 8, sparse: true,
  worker: typeof Worker !== "undefined", cacheSize: 64,
});
dem.setupMaplibre({ addProtocol } as unknown as Parameters<typeof dem.setupMaplibre>[0]);

export const CONTOUR_LAYER = "contours";

/** Lines every `minor` m, and every `major` m a stronger one with a label,
 *  denser the closer in. */
export const CONTOUR_TILES = dem.contourProtocolUrl({
  thresholds: { 9: [200, 1000], 10: [100, 500], 11: [50, 250], 12: [20, 100], 14: [10, 50] },
  contourLayer: CONTOUR_LAYER,
  elevationKey: "ele",
  levelKey: "level",
  multiplier: 1,
});
