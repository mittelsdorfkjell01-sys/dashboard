/**
 * Turn iPhone/modern photo formats into a plain JPEG before anything else
 * touches the file.
 *
 * The upload pipeline (client validation via <img>, preview, server-side
 * Pillow check) only understands JPG/PNG/WebP. iPhones save HEIC/HEIF, and
 * Chrome/Firefox on desktop cannot even display HEIC — so widening the
 * `accept` list alone would just move the rejection further down. Instead the
 * picked file is converted here once, and every later step sees a JPEG:
 *
 * 1. Native decode (`createImageBitmap`) — Safari handles HEIC, every current
 *    browser handles AVIF. EXIF orientation is baked in.
 * 2. HEIC/HEIF the browser can't decode → a libheif build (`heic-to/csp`, no
 *    eval/WebAssembly, runs in a blob worker; fits the site CSP) that is
 *    loaded lazily, only when such a file is actually picked.
 *
 * The result is capped at 16 MP: iOS Safari refuses larger canvases, and the
 * hero pipeline stores at most 3840 px width anyway (a 4:3 or 16:9 image at
 * 16 MP is still ≥ 4600 px wide, so the 3840 px minimum keeps passing).
 */

export const IMAGE_ACCEPT =
  "image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif,.avif";

const MAX_PIXELS = 16_000_000;
const JPEG_QUALITY = 0.92;

type ConvertKind = "heic" | "avif";

/** Which conversion a picked file needs, or `null` when it's already JPG/PNG/WebP.
 *  Windows browsers often report HEIC with an empty MIME type, so the file
 *  extension counts too. */
export function conversionKind(file: File): ConvertKind | null {
  const type = (file.type || "").toLowerCase();
  const name = file.name.toLowerCase();
  if (/^image\/hei[cf](-sequence)?$/.test(type) || /\.hei[cf]$/.test(name)) return "heic";
  if (type === "image/avif" || name.endsWith(".avif")) return "avif";
  return null;
}

function jpegName(name: string): string {
  return (name.replace(/\.[^./\\]+$/, "") || "bild") + ".jpg";
}

async function bitmapToJpeg(bitmap: ImageBitmap): Promise<Blob> {
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (bitmap.width * bitmap.height)));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY),
  );
  if (!blob) throw new Error("toBlob failed");
  return blob;
}

async function decodeNative(file: Blob): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== "function") return null;
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
}

export class ImageConversionError extends Error {}

/**
 * Returns the file unchanged when it is JPG/PNG/WebP, otherwise a JPEG copy.
 * Throws {@link ImageConversionError} (German message) when the photo can't be
 * decoded at all.
 */
export async function normalizeImageFile(file: File): Promise<File> {
  const kind = conversionKind(file);
  if (!kind) return file;

  let bitmap = await decodeNative(file);
  if (!bitmap && kind === "heic") {
    try {
      const { heicTo } = await import("heic-to/csp");
      bitmap = await heicTo({ blob: file, type: "bitmap" });
    } catch {
      bitmap = null;
    }
  }
  if (!bitmap) {
    throw new ImageConversionError(
      kind === "heic"
        ? "HEIC-Bild konnte nicht umgewandelt werden. Bitte als JPG exportieren."
        : "AVIF-Bild konnte nicht gelesen werden. Bitte als JPG exportieren.",
    );
  }
  try {
    const blob = await bitmapToJpeg(bitmap);
    return new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    throw new ImageConversionError("Bild konnte nicht umgewandelt werden. Bitte als JPG exportieren.");
  } finally {
    bitmap.close?.();
  }
}
