import { describe, expect, it } from "vitest";
import {
  UNSPLASH_UTM,
  creditParts,
  fromGalleryPhoto,
  fromImageRecord,
  hasCredit,
  withUnsplashUtm,
} from "../imageCredit";
import {
  CARD_CDN_WIDTHS,
  CDN_WIDTHS,
  cardHotlinkSrcSet,
  hostedSrcSet,
  hotlinkSrcSet,
  objectPosition,
  unsplashSized,
} from "../heroSource";
import type { ImageRecord } from "../api";

function image(overrides: Partial<ImageRecord> = {}): ImageRecord {
  return {
    url: "https://images.unsplash.com/photo-1",
    source: "Unsplash",
    license: "Unsplash License",
    license_url: "https://unsplash.com/license",
    credit: "Sam Rivera",
    credit_url: "https://unsplash.com/@sam",
    provider: "unsplash",
    source_page: "https://unsplash.com/photos/abc",
    delivery: "hotlinked",
    ...overrides,
  };
}

describe("credit parts", () => {
  it("reads photographer, provider and licence in that order", () => {
    const parts = creditParts(fromImageRecord(image()));
    expect(parts.map((p) => p.key)).toEqual(["photographer", "provider", "license"]);
    expect(parts[0].label).toBe("Sam Rivera");
    expect(parts[1].label).toBe("Unsplash");
    expect(parts[2].label).toBe("Unsplash License");
  });

  it("links each part to where it belongs", () => {
    const parts = creditParts(fromImageRecord(image()));
    expect(parts[0].href).toContain("unsplash.com/@sam");
    expect(parts[1].href).toContain("unsplash.com/photos/abc");
    expect(parts[2].href).toBe("https://unsplash.com/license");
  });

  it("omits parts that have nothing to say rather than rendering them empty", () => {
    const parts = creditParts(
      fromImageRecord(image({ credit_url: null, source_page: null, license_url: null }))
    );
    expect(parts).toHaveLength(3);
    expect(parts.every((p) => p.href === undefined)).toBe(true);
  });

  it("hides our internal upload markers, which are not public licences", () => {
    // A community hero stores the consent version ("v1"); an admin upload
    // stores "own". Printing those next to a name would be noise.
    const consent = creditParts(
      fromImageRecord(image({ provider: "community", license: "v1", credit: "@kitekai" }))
    );
    expect(consent.map((p) => p.key)).toEqual(["photographer", "provider"]);
    expect(consent[0].label).toBe("@kitekai");

    const own = creditParts(fromImageRecord(image({ provider: "upload", license: "own" })));
    expect(own.map((p) => p.key)).not.toContain("license");
  });

  it("still credits a public-domain photo, though nothing requires it", () => {
    const parts = creditParts(
      fromImageRecord(
        image({ provider: "wikimedia", license: "CC0", credit: "Hist. Archive" })
      )
    );
    expect(parts.map((p) => p.label)).toEqual([
      "Hist. Archive",
      "Wikimedia Commons",
      "CC0",
    ]);
  });

  it("returns nothing for a missing image", () => {
    expect(fromImageRecord(null)).toBeNull();
    expect(creditParts(null)).toEqual([]);
    expect(hasCredit(null)).toBe(false);
  });

  it("renders a gallery row through the same path as a hero", () => {
    const parts = creditParts(
      fromGalleryPhoto({
        credit: "Ana Ruiz",
        source: "wikimedia_commons",
        license_name: "CC BY-SA 4.0",
        license_url: "https://creativecommons.org/licenses/by-sa/4.0",
        source_url: "https://commons.wikimedia.org/wiki/File:X.jpg",
      })
    );
    expect(parts.map((p) => p.label)).toEqual([
      "Ana Ruiz",
      "Wikimedia Commons",
      "CC BY-SA 4.0",
    ]);
  });

  it("labels a community upload as Community, not as its internal slug", () => {
    const parts = creditParts(
      fromGalleryPhoto({ credit: "@surferin", source: "user_upload" })
    );
    expect(parts.map((p) => p.label)).toEqual(["@surferin", "Community"]);
  });
});

describe("unsplash referral parameters", () => {
  it("adds them to Unsplash links", () => {
    expect(withUnsplashUtm("https://unsplash.com/@sam", "unsplash")).toBe(
      `https://unsplash.com/@sam?${UNSPLASH_UTM}`
    );
  });

  it("appends to an existing query string", () => {
    expect(withUnsplashUtm("https://unsplash.com/x?a=1", "unsplash")).toBe(
      `https://unsplash.com/x?a=1&${UNSPLASH_UTM}`
    );
  });

  it("does not double up when the server already added them", () => {
    const already = `https://unsplash.com/@sam?${UNSPLASH_UTM}`;
    expect(withUnsplashUtm(already, "unsplash")).toBe(already);
  });

  it("leaves other providers alone", () => {
    expect(withUnsplashUtm("https://www.pexels.com/@marta", "pexels")).toBe(
      "https://www.pexels.com/@marta"
    );
  });
});

describe("hotlinked delivery", () => {
  it("resizes through the Unsplash CDN instead of shipping the original", () => {
    const srcset = hotlinkSrcSet("https://images.unsplash.com/photo-1", "unsplash");
    expect(srcset).toBeDefined();
    for (const width of CDN_WIDTHS) {
      expect(srcset).toContain(`w=${width}`);
      expect(srcset).toContain(`${width}w`);
    }
  });

  it("uses a bounded responsive set for browse cards", () => {
    const srcset = cardHotlinkSrcSet("https://images.unsplash.com/photo-card");
    expect(srcset).toBeDefined();
    for (const width of CARD_CDN_WIDTHS) {
      expect(srcset).toContain(`w=${width}`);
      expect(srcset).toContain(`${width}w`);
    }
    expect(srcset).not.toContain("3840w");
    expect(cardHotlinkSrcSet("https://example.com/photo.jpg")).toBeUndefined();
  });

  it("lets Unsplash pick AVIF/WebP for browsers that accept them", () => {
    const sized = unsplashSized("https://images.unsplash.com/p", 640);
    expect(sized).toContain("auto=format");
    expect(sized).not.toContain("fm=jpg");
  });

  it("sizes Commons card thumbnails with Wikimedia's fixed steps only", () => {
    const thumb =
      "https://upload.wikimedia.org/wikipedia/commons/thumb/0/08/Praia_do_Baleal%2C_Peniche.jpg/960px-Praia_do_Baleal%2C_Peniche.jpg";
    expect(cardHotlinkSrcSet(thumb)).toBe(
      [
        "https://upload.wikimedia.org/wikipedia/commons/thumb/0/08/Praia_do_Baleal%2C_Peniche.jpg/330px-Praia_do_Baleal%2C_Peniche.jpg 330w",
        "https://upload.wikimedia.org/wikipedia/commons/thumb/0/08/Praia_do_Baleal%2C_Peniche.jpg/500px-Praia_do_Baleal%2C_Peniche.jpg 500w",
        `${thumb} 960w`,
      ].join(", "),
    );
    // Never a step wider than the stored thumbnail (it could be an upscale).
    expect(cardHotlinkSrcSet(thumb.replace(/960px-/, "400px-"))).toContain("330px-");
    expect(cardHotlinkSrcSet(thumb.replace(/960px-/, "400px-"))).not.toContain("500px-");
    // An original file has no known width: left as it is.
    expect(cardHotlinkSrcSet("https://upload.wikimedia.org/wikipedia/commons/a/a3/Praia_de_Lahinch.jpg")).toBeUndefined();
  });

  it("never upscales", () => {
    expect(unsplashSized("https://images.unsplash.com/p", 1600)).toContain("fit=max");
  });

  it("keeps an existing query string intact", () => {
    const sized = unsplashSized("https://images.unsplash.com/p?ixid=abc", 800);
    expect(sized).toContain("ixid=abc");
    expect(sized).toContain("&w=800");
  });

  it("gives up rather than guessing another CDN's parameter names", () => {
    expect(hotlinkSrcSet("https://images.pexels.com/p.jpg", "pexels")).toBeUndefined();
    expect(hotlinkSrcSet("https://example.com/p.jpg", null)).toBeUndefined();
  });
});

describe("hosted responsive delivery", () => {
  it("uses only adaptive derivatives declared in the URL", () => {
    const url = "/media/images/ab/hash-responsive-480_1280.avif";
    const srcset = hostedSrcSet(url, 1600);
    expect(srcset).toContain("hash-responsive-480_1280-w480.avif 480w");
    expect(srcset).toContain("hash-responsive-480_1280-w1280.avif 1280w");
    expect(srcset).not.toContain("w768.avif");
  });

  it("uses the canonical source when no derivative saves enough bytes", () => {
    expect(hostedSrcSet("/media/images/ab/hash-responsive-none.avif", 1600)).toBeUndefined();
  });

  it("uses only derivatives that exist below the canonical width", () => {
    const url = "/media/spots/1/hero-v-responsive.avif";
    const srcset = hostedSrcSet(url, 1600);
    expect(srcset).toContain("hero-v-responsive-w480.avif 480w");
    expect(srcset).toContain("hero-v-responsive-w768.avif 768w");
    expect(srcset).toContain("hero-v-responsive-w1280.avif 1280w");
    expect(srcset).toContain(`${url} 1600w`);
    expect(srcset).not.toContain("w1920.avif");
  });

  it("keeps legacy single-file uploads as a safe fallback", () => {
    expect(hostedSrcSet("/media/spots/1/hero-old.webp", 1600)).toBeUndefined();
    expect(hostedSrcSet("/media/spots/1/hero-v-responsive.webp", null)).toBeUndefined();
  });
});

describe("focal point", () => {
  it("becomes an object-position the browser understands", () => {
    expect(objectPosition({ x: 30, y: 70 })).toBe("30% 70%");
  });

  it("is absent when no focal point was chosen", () => {
    expect(objectPosition(null)).toBeUndefined();
    expect(objectPosition(undefined)).toBeUndefined();
  });
});
