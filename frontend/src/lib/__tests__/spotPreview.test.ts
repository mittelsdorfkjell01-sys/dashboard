import { afterEach, describe, expect, it } from "vitest";
import { __resetCache, mutate } from "../swr";
import { rememberLandingCatalogSeed } from "../landingCatalogSeed";
import { findSpotPreview } from "../spotPreview";

const summary = (id: string, slug: string, name: string) => ({
  id, slug, name, region_id: null, region_name: "Peniche", region_country: "PT",
  location: { lat: 39.3, lon: -9.3 }, sports: ["surf"], water_type: ["ocean"],
  status: "published", image: null,
});

afterEach(() => __resetCache());

describe("findSpotPreview", () => {
  it("finds a spot from a cached landing catalogue by slug or id", () => {
    mutate("spots:landing", () => ({ spots: [summary("id-1", "baleal", "Baleal")], total: 1 }));
    expect(findSpotPreview("baleal")?.name).toBe("Baleal");
    expect(findSpotPreview("id-1")?.name).toBe("Baleal");
    expect(findSpotPreview("unknown")).toBeNull();
    expect(findSpotPreview(undefined)).toBeNull();
  });

  it("reads plain spot lists and falls back to the build catalogue", () => {
    mutate('spots:{"limit":100}', () => [summary("id-2", "somo", "Somo")]);
    rememberLandingCatalogSeed({
      spots: [summary("id-3", "thurso", "Thurso East")], total: 1, version: "v", page_size: 24, origins_mixed: false,
    });
    expect(findSpotPreview("somo")?.name).toBe("Somo");
    expect(findSpotPreview("thurso")?.name).toBe("Thurso East");
  });
});
