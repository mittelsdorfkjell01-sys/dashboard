import { describe, expect, it } from "vitest";
import { IMAGE_ACCEPT, conversionKind, normalizeImageFile } from "../imageNormalize";

const file = (name: string, type: string) => new File([new Uint8Array([1, 2, 3])], name, { type });

describe("imageNormalize", () => {
  it("detects HEIC/HEIF by MIME type or extension (Windows reports an empty type)", () => {
    expect(conversionKind(file("IMG_0001.HEIC", ""))).toBe("heic");
    expect(conversionKind(file("photo.heif", ""))).toBe("heic");
    expect(conversionKind(file("x", "image/heic"))).toBe("heic");
    expect(conversionKind(file("x", "image/heif-sequence"))).toBe("heic");
    expect(conversionKind(file("x.avif", ""))).toBe("avif");
    expect(conversionKind(file("x", "image/avif"))).toBe("avif");
  });

  it("leaves JPG/PNG/WebP untouched", async () => {
    for (const f of [file("a.jpg", "image/jpeg"), file("a.png", "image/png"), file("a.webp", "image/webp")]) {
      expect(conversionKind(f)).toBeNull();
      await expect(normalizeImageFile(f)).resolves.toBe(f);
    }
  });

  it("lets the picker offer iPhone and AVIF photos", () => {
    for (const token of ["image/heic", "image/heif", ".heic", ".avif", "image/jpeg"]) {
      expect(IMAGE_ACCEPT.split(",")).toContain(token);
    }
  });
});
