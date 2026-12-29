import * as maplibregl from "maplibre-gl";
import type { Map as MapLibreMap } from "maplibre-gl";
import { t } from "i18next";
import { intlLocale } from "../lib/i18n/locale";
import type { DecodedFieldTile } from "../weather-map/fieldTile";
import type { FieldViewportBounds } from "../weather-map/contracts";
import type { GroundView } from "./mapStyle";
import type { SpotLayerState } from "./spotLayers";
import { TUNING } from "./mapTuning";

/** Shared URL zoom is Leaflet's 256px convention; MapLibre's world is 512px. */
export const toCanvasZoom = (shared: number) => shared - 1;
export const toSharedZoom = (canvas: number) => canvas + 1;
/** Close enough for a parking place or a slipway (2026-12-26: "sehr nah
 *  ranzoomen"; before 13). The imagery goes to 19, the drawn map overzooms. */
export const MAX_ZOOM = TUNING.maxZoom.value;
/** A map without a shared camera frames Europe's spots (2026-12-27), never
 *  closer than this (shared zoom), with room for the search and the controls. */
export const OVERVIEW_MAX_ZOOM = TUNING.overviewMaxZoom.value;
export function overviewPadding(map: MapLibreMap) {
  const { clientWidth: width, clientHeight: height } = map.getCanvas();
  const side = Math.min(48, width * 0.1), top = Math.min(96, height * 0.15), bottom = Math.min(120, height * 0.18);
  return { top, bottom, left: side, right: side };
}

/** A tapped or searched spot: close to the beach (N05, 2026-12-22). */
export const SPOT_CLOSE_ZOOM = TUNING.spotCloseZoom.value;
export const HOUR_MS = 3_600_000;
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const hourKey = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS;
/** A spot, or (wind/waves, 2026-11-21) any tapped point on the map. */
export type Selection = { kind: "spot"; id: string } | { kind: "point"; lng: number; lat: number };

/** The choice a link carries (option 36, 2026-12-29): a spot, or a tapped point. */
export function selectionFromUrl(state: { spot?: string; point?: [number, number] }): Selection | null {
  if (state.spot) return { kind: "spot", id: state.spot };
  return state.point ? { kind: "point", lng: state.point[0], lat: state.point[1] } : null;
}

/** Ebenen (2026-11-20): the wind is drawn as particles OR arrows, never both. */
export interface Layers {
  wind: { field: boolean; display: "particles" | "arrows" };
  waves: { field: boolean; arrows: boolean };
}

/** How far back the clock reaches (2026-11-21: "Jetzt in der Mitte, nach
 *  links in die Vergangenheit"). It can only show what the publication still
 *  carries — in practice the hours since the model run started. */
const PAST_MS = 24 * HOUR_MS;
const FUTURE_MS = 7 * 24 * HOUR_MS;
/** A publication ending further back than this is expired, not a forecast. */
export const STALE_AFTER_MS = TUNING.staleAfterHours.value * HOUR_MS;
export function clockTimes(times: string[], now = Date.now()): string[] {
  const ordered = [...times].sort((a, b) => Date.parse(a) - Date.parse(b));
  const inWindow = ordered.filter((time) => { const at = Date.parse(time); return at >= now - PAST_MS && at <= now + FUTURE_MS; });
  return inWindow.length ? inWindow : ordered;
}

/** The spot forecast is the product's own (consensus, calibrated) — say so
 *  with its timestamp instead of an internal model key. */
export function spotSourceLabel(generatedAt?: string): string {
  const at = generatedAt ? new Date(generatedAt) : null;
  const stamp = at && !Number.isNaN(at.getTime()) ? t("map.stamp", { at: new Intl.DateTimeFormat(intlLocale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(at) }) : "";
  return t("map.spotSource", { stamp });
}

export function visibleBounds(map: MapLibreMap): FieldViewportBounds {
  const bounds = map.getBounds();
  return { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() };
}

/** Web-Mercator tile position (fractional) of a longitude / latitude. */
const tileXf = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
const tileYf = (lat: number, z: number) => {
  const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z;
};
export const tileCol = (lon: number, z: number) => Math.floor(tileXf(lon, z));
export const tileRow = (lat: number, z: number) => Math.floor(tileYf(lat, z));

/** Do the drawn field tiles reach every corner of the view? Only when they do
 *  not is a mid-gesture swap worth it (it re-seeds the particles). */
export function coversView(tiles: DecodedFieldTile[], bounds: maplibregl.LngLatBounds): boolean {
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
export function widen(bounds: maplibregl.LngLatBounds, factor: number): maplibregl.LngLatBounds {
  const center = bounds.getCenter();
  const halfLon = ((bounds.getEast() - bounds.getWest()) / 2) * factor;
  const halfLat = ((bounds.getNorth() - bounds.getSouth()) / 2) * factor;
  return new maplibregl.LngLatBounds(
    [Math.max(-180, center.lng - halfLon), Math.max(-85, center.lat - halfLat)],
    [Math.min(180, center.lng + halfLon), Math.min(85, center.lat + halfLat)],
  );
}

/** Does a set of decoded tiles belong to the product on screen? */
export function tilesAre(tiles: DecodedFieldTile[], product: "wind" | "waves"): boolean {
  const arrays = tiles[0]?.arrays;
  if (!arrays) return false;
  return product === "waves" ? Boolean(arrays.wave_u) : Boolean(arrays.wind_u);
}

/** Spot names: white on imagery, dark on Meeresboden's light land. */
export function inkFor(ground: GroundView["ground"]): SpotLayerState["ink"] {
  return ground === "satellite" ? "light" : "dark";
}
