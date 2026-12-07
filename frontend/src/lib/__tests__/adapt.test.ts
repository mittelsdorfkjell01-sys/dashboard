import { describe, expect, it } from "vitest";
import { usableMediaUrl, type Region, type SpotRead, type SpotSummary } from "../api";
import { adaptSpot, regionLabel } from "../adapt";

const summary = (over: Partial<SpotSummary> = {}): SpotSummary => ({
  id: "uuid-1",
  slug: "laboe",
  name: "Laboe",
  region_id: "r1",
  region_name: null,
  region_country: null,
  location: { lat: 54.4, lon: 10.2 },
  sports: ["kitesurf"],
  water_type: ["sea"],
  bottom_type: ["sand"],
  level: ["beginner"],
  water_character: ["chop"],
  style: ["freeride"],
  facilities: { parking: { available: true } },
  status: "published",
  facing: 45,
  image: null,
  typical_wind_kt: null,
  typical_wave_height_m: null,
  wind_availability: null,
  ...over,
});

const region: Region = {
  id: "r1",
  slug: "kieler-bucht",
  name: "Kieler Bucht",
  country: "DE",
  center: null,
  description: null,
  image: null,
  season: null,
  defaults: null,
  status: "published",
  updated_at: "2024-01-01T00:00:00Z",
  spot_count: 0,
  sports: [],
};

describe("adaptSpot", () => {
  it("maps identity, coords and category fields", () => {
    const s = adaptSpot(summary(), region);
    expect(s.id).toBe("uuid-1");
    expect(s.uuid).toBe("uuid-1");
    expect(s.coords).toEqual([54.4, 10.2]);
    expect(s.region).toBe("Kieler Bucht, Deutschland");
    expect(s.level).toEqual(["beginner"]);
    expect(s.waterCharacter).toEqual(["chop"]);
    expect(s.style).toEqual(["freeride"]);
    expect(s.facilities).toEqual({ parking: { available: true } });
  });

  it("maps `facing` only to the explicit editorial orientation field", () => {
    const s = adaptSpot(summary({ facing: 220 }), region);
    expect(s.facingDeg).toBe(220);
  });

  it("leaves both unset when facing is null, rather than inventing a bearing", () => {
    const s = adaptSpot(summary({ facing: null }), region);
    expect(s.facingDeg).toBeUndefined();
  });

  it("keeps editorial classification separate from community origin", () => {
    const s = adaptSpot(summary({
      origin: "community",
      contributor_name: "Lena K.",
      editorial_classification: "worth_trip",
    }), region);
    expect(s.origin).toBe("community");
    expect(s.contributorName).toBe("Lena K.");
    expect(s.editorialClassification).toBe("worth_trip");
  });

  it("leaves image empty when none is set (branded fallback, no picsum)", () => {
    const s = adaptSpot(summary({ image: null }), region);
    expect(s.image).toBe("");
    expect(s.hero).toBeUndefined();
  });

  it("treats seed sentinels and reserved example hosts as no image", () => {
    for (const url of [
      "https://placeholder.local/region/tarifa.jpg",
      "https://example.com/img/tarifa.jpg",
      "https://cdn.example.org/a.jpg",
      "https://photos.invalid/a.jpg",
    ]) {
      expect(adaptSpot(summary({ image: { url } }), region).image).toBe("");
      expect(usableMediaUrl(url)).toBeUndefined();
    }
    // A real host that merely contains the word stays usable.
    expect(usableMediaUrl("https://example.community.org/a.jpg")).toBe("https://example.community.org/a.jpg");
    expect(usableMediaUrl("https://images.unsplash.com/photo-1")).toBe("https://images.unsplash.com/photo-1");
  });

  it("resolves a stored image URL", () => {
    const s = adaptSpot(summary({ image: { url: "/media/spots/x/hero.jpg" } }), region);
    expect(s.image).toContain("/media/spots/x/hero.jpg");
    expect(s.hero).toContain("/media/spots/x/hero.jpg");
  });

  it("derives wind, description and the safety notice from editorial", () => {
    const detail = {
      ...summary(),
      editorial: {
        wind_range: [14, 26],
        description: "Schöner Spot.",
        safety_notice: "Starke Strömung.",
      },
    } as unknown as SpotRead;
    const s = adaptSpot(detail, region);
    expect(s.wind).toBe(20); // midpoint of 14..26
    expect(s.description).toBe("Schöner Spot.");
    expect(s.safetyNotice).toBe("Starke Strömung.");
  });

  it("treats an 'n/a' description as no description", () => {
    const detail = { ...summary(), editorial: { description: "n/a" } } as unknown as SpotRead;
    expect(adaptSpot(detail, region).description).toBeUndefined();
  });

  it("uses the English texts for an English reader", () => {
    const detail = {
      ...summary(),
      editorial: {
        description: "Sandiger Beachbreak.",
        description_en: "Sandy beach break.",
        safety_notice: "Starke Strömung.",
        safety_notice_en: "Strong current.",
      },
    } as unknown as SpotRead;
    const en = adaptSpot(detail, region, "en");
    expect(en.description).toBe("Sandy beach break.");
    expect(en.safetyNotice).toBe("Strong current.");
    const de = adaptSpot(detail, region, "de");
    expect(de.description).toBe("Sandiger Beachbreak.");
    expect(de.safetyNotice).toBe("Starke Strömung.");
  });

  it("falls back to German when a translation is missing", () => {
    const detail = {
      ...summary(),
      editorial: { description: "Sandiger Beachbreak.", safety_notice: "Starke Strömung.", safety_notice_en: " " },
    } as unknown as SpotRead;
    const en = adaptSpot(detail, region, "en");
    expect(en.description).toBe("Sandiger Beachbreak.");
    expect(en.safetyNotice).toBe("Starke Strömung.");
  });
});

describe("regionLabel", () => {
  it("joins name and country, tolerates missing country", () => {
    expect(regionLabel(region)).toBe("Kieler Bucht, Deutschland");
    expect(regionLabel({ ...region, country: null })).toBe("Kieler Bucht");
    expect(regionLabel(undefined)).toBe("");
  });
});
