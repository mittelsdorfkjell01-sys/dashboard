import type { Map as MapLibreMap } from "maplibre-gl";
import { sportGlyphSrc } from "../lib/mapMarks";
import type { SpotKind } from "./spotLayers";

/**
 * The One Pin Rule's marks as map images (2026-12-03). Until then the spots
 * were DOM buttons re-projected on every camera frame; now MapLibre draws
 * them in the map itself, and these canvases reproduce the former CSS pins
 * exactly (`.swd-pm-dot`, `.swd-pm-cluster`, `.swd-pm-name`, removed from
 * public-map.css; `.swd-mark-selected` in index.css stays for the other maps).
 *
 * All drawn at 2× and handed over with `pixelRatio: 2`, so they stay sharp.
 * Marks keep their soft halo (the pin shadow `--pm-mark-halo`); text has none
 * (Crisp Text Rule).
 */

const RATIO = 2;
const SPOT_INK = "#1A1F24";
const RING = "#FFFFFF";
const SELECTED = "#2F475A";
const MARK_INK = "#241C17";
const HALO = { color: "rgba(15, 25, 25, 0.35)", blur: 4, y: 1 };
const SELECTED_HALO = { color: "rgba(0, 0, 0, 0.35)", blur: 5, y: 1 };
/** The house mark (lib/icons EditorialMarkIcon), 24-unit viewBox. */
const HOUSE_MARK = "M12 2.5c4 0 6.7 2.7 6.7 7.3 0 4.7-3.4 9.9-6.7 12.7-3.3-2.8-6.7-8-6.7-12.7 0-4.6 2.7-7.3 6.7-7.3Zm0 4.8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z";

export const NAME_FONT = '500 12px Poppins, system-ui, -apple-system, "Segoe UI", sans-serif';
const COUNT_FONT = "700 13px Manrope, Poppins, system-ui, sans-serif";

/** Cluster discs grow in three steps, as before (30 / 36 / 42 px). */
export function clusterSize(count: number): number {
  return count < 10 ? 30 : count < 50 ? 36 : 42;
}

function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * RATIO);
  canvas.height = Math.ceil(height * RATIO);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2D canvas unavailable");
  context.scale(RATIO, RATIO);
  return { canvas, context };
}

function circle(context: CanvasRenderingContext2D, x: number, y: number, radius: number, fill: string, halo?: typeof HALO) {
  context.save();
  if (halo) {
    // Canvas shadows ignore the transform: blur and offset in device pixels.
    context.shadowColor = halo.color;
    context.shadowBlur = halo.blur * RATIO;
    context.shadowOffsetY = halo.y * RATIO;
  }
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = fill;
  context.fill();
  context.restore();
}

function add(map: MapLibreMap, id: string, canvas: HTMLCanvasElement) {
  if (map.hasImage(id)) return;
  const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  map.addImage(id, { width: canvas.width, height: canvas.height, data: new Uint8Array(data.data.buffer) }, { pixelRatio: RATIO });
}

/** Room for the halo around a mark. */
const PAD = 6;

/** The three quiet dots: plain (14 px, white ring), editorial (16 px with the
 *  house mark), community (open: white with a dark inset ring, no outer ring). */
function drawDot(kind: SpotKind): HTMLCanvasElement {
  if (kind === "editorial") {
    const size = 20 + PAD * 2, c = size / 2;
    const { canvas, context } = surface(size, size);
    circle(context, c, c, 10, RING, HALO);
    circle(context, c, c, 8, SPOT_INK);
    context.save();
    context.translate(c - 5, c - 5);
    context.scale(10 / 24, 10 / 24);
    context.fillStyle = RING;
    context.fill(new Path2D(HOUSE_MARK), "evenodd");
    context.restore();
    return canvas;
  }
  if (kind === "community") {
    const size = 14 + PAD * 2, c = size / 2;
    const { canvas, context } = surface(size, size);
    circle(context, c, c, 7, SPOT_INK, HALO);
    circle(context, c, c, 4, RING);
    return canvas;
  }
  const size = 18 + PAD * 2, c = size / 2;
  const { canvas, context } = surface(size, size);
  circle(context, c, c, 9, RING, HALO);
  circle(context, c, c, 7, SPOT_INK);
  return canvas;
}

function addDots(map: MapLibreMap) {
  add(map, "swd-dot", drawDot("plain"));
  add(map, "swd-dot-editorial", drawDot("editorial"));
  add(map, "swd-dot-community", drawDot("community"));
}

function drawCluster(count: number): HTMLCanvasElement {
  const diameter = clusterSize(count);
  const size = diameter + PAD * 2, c = size / 2;
  const { canvas, context } = surface(size, size);
  circle(context, c, c, diameter / 2, RING, HALO);
  context.font = COUNT_FONT;
  context.fillStyle = MARK_INK;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(String(count), c, c + 0.5);
  return canvas;
}

function addCluster(map: MapLibreMap, id: string, count: number) {
  add(map, id, drawCluster(count));
}

/** A mark drawn exactly as the map draws it, as a fresh canvas for the page
 *  (the bloom overlay, 2026-12-04); `size` is its CSS size in px. */
export function markCanvas(mark: { kind: "cluster"; count: number } | { kind: "spot"; spotKind: SpotKind }): { canvas: HTMLCanvasElement; size: number } {
  const canvas = mark.kind === "cluster" ? drawCluster(mark.count) : drawDot(mark.spotKind);
  return { canvas, size: canvas.width / RATIO };
}

function addName(map: MapLibreMap, id: string, name: string, ink: string) {
  const probe = surface(1, 1).context;
  probe.font = NAME_FONT;
  // As `.swd-pm-name`: one line, at most 200 px, ellipsis.
  let text = name;
  if (probe.measureText(text).width > 200) {
    while (text.length > 1 && probe.measureText(`${text}…`).width > 200) text = text.slice(0, -1);
    text = `${text.trimEnd()}…`;
  }
  const width = Math.ceil(probe.measureText(text).width) + 2;
  const { canvas, context } = surface(width, 18);
  context.font = NAME_FONT;
  context.fillStyle = ink;
  context.textBaseline = "middle";
  context.fillText(text, 1, 9);
  add(map, id, canvas);
}

const glyphs = new Map<string, Promise<HTMLImageElement>>();
function glyph(src: string): Promise<HTMLImageElement> {
  let pending = glyphs.get(src);
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = src;
    });
    glyphs.set(src, pending);
  }
  return pending;
}

/** Id of the selected-spot disc for a spot's first sport. */
export function selectedImageId(sports?: readonly string[] | null): string {
  return `swd-selected:${sportGlyphSrc(sports)}`;
}

/** The chosen spot: a 26 px slate disc, 2.5 px white ring, the white glyph of
 *  its sport (16 px). Resolves once the glyph has loaded and the image exists. */
export async function ensureSelectedImage(map: MapLibreMap, sports?: readonly string[] | null): Promise<string> {
  const id = selectedImageId(sports);
  if (map.hasImage(id)) return id;
  const image = await glyph(sportGlyphSrc(sports));
  if (map.hasImage(id)) return id;
  const size = 31 + PAD * 2, c = size / 2;
  const { canvas, context } = surface(size, size);
  circle(context, c, c, 15.5, RING, SELECTED_HALO);
  circle(context, c, c, 13, SELECTED);
  // The glyph white, as `filter: brightness(0) invert(1)`.
  const tint = surface(16, 16);
  tint.context.drawImage(image, 0, 0, 16, 16);
  tint.context.globalCompositeOperation = "source-in";
  tint.context.fillStyle = RING;
  tint.context.fillRect(0, 0, 16, 16);
  context.drawImage(tint.canvas, c - 8, c - 8, 16, 16);
  add(map, id, canvas);
  return id;
}

/** The three dots. Call after every style load: a new style has no images. */
export const addStaticSpotImages = addDots;

/**
 * Cluster counts and spot names are drawn when MapLibre first asks for them.
 * Ids carry what to draw: `swd-cluster:<count>`, `swd-name:<dark|light>:<spotId>`
 * — dark ink on the drawn map, white on imagery (`--pm-name-ink`). Register
 * once per map; the resolver carries over to every later style.
 *
 * Through the resolver, not `styleimagemissing` (2026-12-04): since MapLibre
 * 6.20 that event fires only after the tile was laid out without the image,
 * so a view built once — the landing after a group's bloom — kept every name
 * missing until the zoom changed. The resolver runs before the layout.
 */
export function drawSpotImagesOnDemand(map: MapLibreMap, names: () => Map<string, string>) {
  map.setMissingStyleImageResolver((id: string) => {
    if (id.startsWith("swd-cluster:")) addCluster(map, id, Number(id.slice("swd-cluster:".length)));
    else if (id.startsWith("swd-name:")) {
      const [, ink, spotId] = id.split(":");
      const name = names().get(spotId);
      if (name) addName(map, id, name, ink === "light" ? RING : MARK_INK);
    }
  });
  return () => { map.setMissingStyleImageResolver(null); };
}
