import { describe, expect, it } from "vitest";
import { galleryImageAttributes } from "../heroSource";

const SIZES = "(max-width: 639px) 100vw, 40vw";

describe("galleryImageAttributes", () => {
  it("sizes an unsized Unsplash original through the provider CDN", () => {
    const url = "https://images.unsplash.com/photo-1?ixid=abc&ixlib=rb-4.1.0";
    const attributes = galleryImageAttributes(url, null, SIZES);
    expect(attributes.src).toContain("w=1024");
    expect(attributes.srcSet).toContain("w=640");
    expect(attributes.srcSet!.split(", ").every((entry) => entry.includes("&w="))).toBe(true);
    expect(attributes.sizes).toBe(SIZES);
  });

  it("keeps an Unsplash URL that already pins a width", () => {
    const url = "https://images.unsplash.com/photo-1?w=1600&q=80";
    expect(galleryImageAttributes(url, null, SIZES)).toEqual({ src: url, srcSet: undefined, sizes: undefined });
  });

  it("leaves other providers untouched rather than guessing their URL scheme", () => {
    const url = "https://upload.wikimedia.org/wikipedia/commons/9/93/Beachside.jpg";
    expect(galleryImageAttributes(url, 4000, SIZES)).toEqual({ src: url, srcSet: undefined, sizes: undefined });
  });

  it("prefers the hosted width ladder when one exists", () => {
    const url = "https://blob.example.net/spots/x/photo-responsive.jpg";
    const attributes = galleryImageAttributes(url, 2000, SIZES);
    expect(attributes.srcSet).toContain("photo-responsive-w480.jpg 480w");
    expect(attributes.src).toBe(url);
  });
});
