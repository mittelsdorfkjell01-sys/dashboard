/**
 * Terrain response tiles for the map animation (2026-12-26, docs/terrain-flow.md).
 *
 * The wind and wave fields are a few kilometres coarse; a bay or a hill
 * behind a beach is smaller than one of their cells. The backend computes,
 * per web-mercator tile at zoom 9 (~200 m pixels) and per 30° "from" sector,
 * how the terrain changes the wind there (speed factor, turning, turbulence)
 * and how open the water is towards an incoming sea. The particles and the
 * wave colour read these here.
 *
 * Test phase (user decision 2026-12-26): ONLY the animation uses them —
 * no forecast number (spot, Daten page, tapped point) is ever corrected.
 *
 * Tiles load on demand the first time a particle or a wave pixel asks for
 * them; until they arrive the answer is "no correction".
 */

export const TERRAIN_ZOOM = 9;
export const TERRAIN_SECTORS = 12;
const SECTOR_WIDTH = 360 / TERRAIN_SECTORS;
/** Below this map zoom the effect is smaller than a pixel: no tiles, no correction. */
export const TERRAIN_MIN_MAP_ZOOM = 8.5;
const MAX_TILES = 480;
const TURN_SCALE_DEG = 45;

export type TerrainProduct = "wind" | "waves";

/** Tile format this client reads (app/terrain_flow VERSION). tf2 (2026-12-27):
 *  lee "Schlingern", offshore shore strip, turbulence 7 bit + sea bit in B. */
export const TERRAIN_VERSION = "tf2";

interface TerrainTile {
  /** 1 for a neutral tile (nothing changes there), else 256. */
  size: number;
  /** RGBA bytes, as decoded. */
  data: Uint8ClampedArray;
}

export interface WindResponse {
  /** Factor on the wind speed. */
  speed: number;
  /** Turning of the wind, compass degrees, clockwise +. */
  turnDeg: number;
  /** 0…1, how sheltered/turbulent (lee). */
  turbulence: number;
  /** 0…1 share of sea around the point where it is turbulent (the vortex street, "Insel C"). */
  sea: number;
}

const NEUTRAL_WIND: WindResponse = { speed: 1, turnDeg: 0, turbulence: 0, sea: 0 };

/**
 * The base URL of the tiles (…/terrain-flow/tf2), or null when the feature is
 * off. The setting may name a version (…/tf1 in Vercel): this client always
 * asks for the format it reads, so a new format needs no settings change.
 */
export function terrainFlowBaseUrl(raw = import.meta.env.VITE_TERRAIN_FLOW_URL as string | undefined): string | null {
  const base = raw?.trim().replace(/\/+$/, "").replace(/\/tf\d+$/, "");
  return base ? `${base}/${TERRAIN_VERSION}` : null;
}

/** Channels read from a wind tile: red, green, then the blue byte as turbulence (WIND_TURBULENCE) and sea bit (WIND_SEA). */
const WIND_TURBULENCE = 4, WIND_SEA = 5;
const WIND_CHANNELS = [0, 1, WIND_TURBULENCE, WIND_SEA];

/** A raw byte (0…3) or a channel decoded from the blue byte (WIND_TURBULENCE, WIND_SEA). */
function channelValue(data: Uint8ClampedArray, offset: number, channel: number): number {
  if (channel < 4) return data[offset + channel];
  const decoded = decodeTurbulence(data[offset + 2]);
  return channel === WIND_TURBULENCE ? decoded.turbulence : decoded.sea;
}

/** Wind tile blue channel (tf2): turbulence 0…1 and whether the pixel is sea. */
export function decodeTurbulence(blue: number): { turbulence: number; sea: number } {
  return blue >= 128 ? { turbulence: (blue - 128) / 127, sea: 1 } : { turbulence: blue / 127, sea: 0 };
}

export function tileXY(longitude: number, latitude: number, zoom = TERRAIN_ZOOM): { x: number; y: number; fx: number; fy: number } {
  const n = 2 ** zoom;
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, latitude));
  const wx = ((longitude + 180) / 360) * n;
  const wy = ((1 - Math.asinh(Math.tan((clamped * Math.PI) / 180)) / Math.PI) / 2) * n;
  const x = Math.floor(wx), y = Math.floor(wy);
  return { x, y, fx: wx - x, fy: wy - y };
}

/** Compass bearing the wind comes FROM, for a vector (u east, v north) it blows TOWARD. */
export function fromBearing(u: number, v: number): number {
  const deg = (Math.atan2(-u, -v) * 180) / Math.PI;
  return deg < 0 ? deg + 360 : deg;
}

/** Rotates a vector (u east, v north) clockwise by `deg` compass degrees and scales it. */
export function turnAndScale(u: number, v: number, deg: number, factor: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  return [(u * c + v * s) * factor, (-u * s + v * c) * factor];
}

/** The two sectors around `bearing` and the weight of the second. */
export function sectorBlend(bearing: number): [number, number, number] {
  const s = (((bearing % 360) + 360) % 360) / SECTOR_WIDTH;
  const a = Math.floor(s) % TERRAIN_SECTORS;
  return [a, (a + 1) % TERRAIN_SECTORS, s - Math.floor(s)];
}

async function decodePng(blob: Blob): Promise<TerrainTile> {
  const bitmap = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  // Read the size first: a closed bitmap reports 0 × 0.
  const size = bitmap.width, height = bitmap.height;
  const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(size, height) : Object.assign(document.createElement("canvas"), { width: size, height });
  const context = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error("no 2d context");
  context.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return { size, data: context.getImageData(0, 0, size, height).data };
}

export class TerrainFlowSource {
  private readonly tiles = new Map<string, TerrainTile | null>();
  private readonly pending = new Set<string>();
  private active = false;
  private loaded = 0;

  /** `onTile`: a tile arrived, the caller may want to redraw. */
  constructor(
    private readonly baseUrl: string,
    private readonly onTile: () => void = () => undefined,
    private readonly load: (url: string) => Promise<TerrainTile | null> = async (url) => {
      const response = await fetch(url);
      if (!response.ok) return null;
      return decodePng(await response.blob());
    },
  ) {}

  /** Only at close zoom; below it every answer is neutral and nothing loads. */
  setMapZoom(zoom: number) { this.active = zoom >= TERRAIN_MIN_MAP_ZOOM; }

  get isActive() { return this.active; }

  /** How many tiles have arrived so far (tests, debugging). */
  get loadedCount() { return this.loaded; }

  private tile(product: TerrainProduct, sector: number, x: number, y: number): TerrainTile | null | undefined {
    const key = `${product}/${sector}/${x}/${y}`;
    const known = this.tiles.get(key);
    if (known !== undefined) {
      // Least recently used last.
      this.tiles.delete(key);
      this.tiles.set(key, known);
      return known;
    }
    if (!this.pending.has(key)) {
      this.pending.add(key);
      this.load(`${this.baseUrl}/${product}/${sector}/${TERRAIN_ZOOM}/${x}/${y}.png`)
        .catch(() => null)
        .then((tile) => {
          this.pending.delete(key);
          this.tiles.set(key, tile);
          this.loaded += 1;
          while (this.tiles.size > MAX_TILES) {
            const oldest = this.tiles.keys().next().value as string | undefined;
            if (oldest === undefined) break;
            this.tiles.delete(oldest);
          }
          this.onTile();
        });
    }
    return undefined;
  }

  /** Bilinear read of channel `channel` (0…255) at the point, or undefined while loading. */
  private read(product: TerrainProduct, sector: number, longitude: number, latitude: number, channels: number[]): number[] | null | undefined {
    const { x, y, fx, fy } = tileXY(longitude, latitude);
    const tile = this.tile(product, sector, x, y);
    if (!tile) return tile;
    if (tile.size === 1) return channels.map((c) => channelValue(tile.data, 0, c));
    const size = tile.size;
    const px = Math.min(size - 1, Math.max(0, fx * size - 0.5)), py = Math.min(size - 1, Math.max(0, fy * size - 0.5));
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const x1 = Math.min(size - 1, x0 + 1), y1 = Math.min(size - 1, y0 + 1);
    const dx = px - x0, dy = py - y0;
    const d = tile.data;
    return channels.map((c) => {
      const a = channelValue(d, (y0 * size + x0) * 4, c), b = channelValue(d, (y0 * size + x1) * 4, c);
      const e = channelValue(d, (y1 * size + x0) * 4, c), f = channelValue(d, (y1 * size + x1) * 4, c);
      return (a * (1 - dx) + b * dx) * (1 - dy) + (e * (1 - dx) + f * dx) * dy;
    });
  }

  /** How the terrain changes wind blowing FROM `bearing` at the point. */
  wind(longitude: number, latitude: number, bearing: number): WindResponse {
    if (!this.active) return NEUTRAL_WIND;
    const [a, b, w] = sectorBlend(bearing);
    const first = this.read("wind", a, longitude, latitude, WIND_CHANNELS);
    const second = w > 0 ? this.read("wind", b, longitude, latitude, WIND_CHANNELS) : first;
    const blend = first && second ? first.map((value, i) => value * (1 - w) + second[i] * w) : first ?? second;
    if (!blend) return NEUTRAL_WIND;
    return { speed: 1 + (blend[0] - 128) / 254, turnDeg: ((blend[1] - 128) / 127) * TURN_SCALE_DEG, turbulence: blend[2], sea: blend[3] };
  }

  /** Exposure 0.3…1 of the water at the point towards a sea FROM `bearing`; 1 = as the model. */
  waves(longitude: number, latitude: number, bearing: number): number {
    if (!this.active) return 1;
    const [a, b, w] = sectorBlend(bearing);
    const first = this.read("waves", a, longitude, latitude, [0]);
    const second = w > 0 ? this.read("waves", b, longitude, latitude, [0]) : first;
    if (first && second) return (first[0] * (1 - w) + second[0] * w) / 255;
    const one = first ?? second;
    return one ? one[0] / 255 : 1;
  }
}
