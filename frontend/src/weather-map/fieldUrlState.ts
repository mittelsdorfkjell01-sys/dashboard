import type { FieldDisplayMode, FieldLayer } from "./contracts";

/** Public map products share one camera and URL contract. */
export type ExplorerMode = "spots" | "wind" | "waves";

export interface FieldUrlState {
  mode: ExplorerMode;
  center: [number, number];
  zoom: number;
  validAt?: string;
  model?: string;
  display: FieldDisplayMode;
  layer: FieldLayer;
  showSpots: boolean;
  /** The map's look (option 36, 2026-12-29): Satellit (default) or Karte. */
  ground: "satellite" | "seafloor";
  globe: boolean;
  depths: boolean;
  /** Tilt and compass of the view, degrees. */
  pitch: number;
  bearing: number;
  /** What is chosen: a spot's id, or a tapped point [lon, lat]. */
  spot?: string;
  point?: [number, number];
}

const DEFAULT_CENTER: [number, number] = [9.3, 48.5];

export function parseFieldUrlState(search: string): FieldUrlState {
  const query = new URLSearchParams(search);
  const requestedMode = query.get("mode");
  const mode: ExplorerMode = requestedMode === "wind" || requestedMode === "waves" ? requestedMode : "spots";
  const lat = Number(query.get("lat"));
  const lon = Number(query.get("lon"));
  const zoom = Number(query.get("z"));
  return {
    mode,
    center:
      Number.isFinite(lat) && lat >= -85 && lat <= 85 && Number.isFinite(lon) && lon >= -180 && lon <= 180
        ? [lon, lat]
        : DEFAULT_CENTER,
    zoom: Number.isFinite(zoom) && zoom >= 1 && zoom <= 18 ? zoom : 3.5,
    validAt: query.get("valid_at") || undefined,
    model: query.get("model") || undefined,
    display: query.get("display") === "arrows" ? "arrows" : "particles",
    layer: (["wind", "waves", "gust", "temperature", "precipitation", "pressure", "clouds"] as FieldLayer[])
      .includes(query.get("layer") as FieldLayer)
      ? query.get("layer") as FieldLayer
      : mode === "waves" ? "waves" : "wind",
    showSpots: query.get("spots") !== "0",
    ground: query.get("ground") === "seafloor" ? "seafloor" : "satellite",
    globe: query.get("globe") === "1",
    depths: query.get("depths") === "1",
    pitch: clampNumber(query.get("pitch"), 0, 85, 0),
    bearing: clampNumber(query.get("bearing"), -180, 180, 0),
    spot: query.get("spot") || undefined,
    point: parsePoint(query.get("pt")),
  };
}

function clampNumber(raw: string | null, min: number, max: number, fallback: number): number {
  const value = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function parsePoint(raw: string | null): [number, number] | undefined {
  const [lat, lon] = (raw ?? "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [lon, lat] : undefined;
}

export function fieldUrlSearch(search: string, patch: Partial<FieldUrlState>): string {
  const current = parseFieldUrlState(search);
  const next = { ...current, ...patch };
  const query = new URLSearchParams(search);
  query.set("mode", next.mode);
  query.set("lat", next.center[1].toFixed(5));
  query.set("lon", next.center[0].toFixed(5));
  query.set("z", next.zoom.toFixed(2));
  if (next.validAt) query.set("valid_at", next.validAt); else query.delete("valid_at");
  if (next.model) query.set("model", next.model); else query.delete("model");
  query.set("display", next.display);
  if (next.layer === "wind") query.delete("layer"); else query.set("layer", next.layer);
  if (next.showSpots) query.delete("spots"); else query.set("spots", "0");
  // The view itself (option 36): written only where it differs from the start.
  if (next.ground === "seafloor") query.set("ground", "seafloor"); else query.delete("ground");
  if (next.globe) query.set("globe", "1"); else query.delete("globe");
  if (next.depths) query.set("depths", "1"); else query.delete("depths");
  if (Math.abs(next.pitch) >= 0.5) query.set("pitch", next.pitch.toFixed(1)); else query.delete("pitch");
  if (Math.abs(next.bearing) >= 0.5) query.set("bearing", next.bearing.toFixed(1)); else query.delete("bearing");
  // One choice at a time: a spot, or (wind/waves) a tapped point.
  if (next.spot) query.set("spot", next.spot); else query.delete("spot");
  if (next.point && !next.spot && next.mode !== "spots") query.set("pt", `${next.point[1].toFixed(5)},${next.point[0].toFixed(5)}`); else query.delete("pt");
  return `?${query}`;
}

/** A link into the weather map, pre-framed on a place, opening on the wind.
 *  `toggle: false` leaves out the Spots half: the switch offers Wind and
 *  Wellen only — what the spot Daten page and the results page open. */
export function windMapHref(center: [number, number], zoom: number, options: { toggle?: boolean } = {}): string {
  return fieldMapHref("wind", center, zoom, options);
}

/** The same link opening on the wind or the wave field — what the spot Daten
 *  tab's map pill opens, following its Wind | Welle switch (2026-12-19). */
export function fieldMapHref(
  mode: "wind" | "waves",
  center: [number, number],
  zoom: number,
  options: { toggle?: boolean } = {},
): string {
  const query = new URLSearchParams({
    mode,
    lat: center[1].toFixed(5),
    lon: center[0].toFixed(5),
    z: zoom.toFixed(2),
  });
  if (options.toggle === false) query.set("toggle", "0");
  return `/map?${query}`;
}

/** A link into the map on its Spots tab, with Wind and Wellen one tap away
 *  (2026-12-02; 2026-11-28 to 2026-12-01 it offered Spots only): what the
 *  landing page and the results page open. Framed on a place when given. */
export function spotMapHref(
  center?: [number, number],
  zoom?: number,
  options: { spotsOnly?: boolean; spot?: string } = {},
): string {
  const query = new URLSearchParams({ mode: "spots" });
  // `spot` opens the map with that spot already chosen (the Spot-Info pill).
  if (options.spot) query.set("spot", options.spot);
  // `only=spots` hides the Spots|Wind|Wellen switch: the region page opens
  // just the spot map it shows itself (2026-12-07).
  if (options.spotsOnly) query.set("only", "spots");
  if (center && zoom !== undefined) {
    query.set("lat", center[1].toFixed(5));
    query.set("lon", center[0].toFixed(5));
    query.set("z", zoom.toFixed(2));
  }
  return `/map?${query}`;
}

export function updateFieldUrl(patch: Partial<FieldUrlState>, replace = true): void {
  const search = fieldUrlSearch(window.location.search, patch);
  const url = `${window.location.pathname}${search}${window.location.hash}`;
  // Keep React Router's entry state (`idx`, `key`): writing null here made
  // the entry look like a fresh tab, so after panning the map the back arrow
  // fell back to the start page and a return lost its remembered state.
  if (replace) window.history.replaceState(window.history.state, "", url);
  else window.history.pushState(null, "", url);
}
