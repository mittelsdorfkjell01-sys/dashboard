import { describe, expect, it } from "vitest";
import { hostedSrcSet, hotlinkSrcSet } from "../heroSource";
import {
  HERO_SEED_COUNT,
  HERO_SEED_ELEMENT_ID,
  HERO_START_SLUGS,
  heroSeedSrcSet,
  heroSeedUrl,
  readHeroSeed,
  selectHeroSeedSpots,
  serializeHeroSeed,
  type HeroSeedSpot,
} from "../landingHeroSeed";

const unsplash = (id: string, heroReel = true): HeroSeedSpot => ({
  id,
  image: {
    url: `https://images.unsplash.com/photo-${id}`,
    delivery: "hotlinked",
    provider: "unsplash",
    hero_reel: heroReel,
  },
});

const BLOB = "https://store.public.blob.vercel-storage.com/images/ab";
const hosted = (id: string, heroReel = true): HeroSeedSpot => ({
  id,
  image: {
    url: `${BLOB}/${id}-responsive-480_768_1280.avif`,
    width: 1920,
    delivery: "hosted",
    provider: "upload",
    hero_reel: heroReel,
  },
});

function documentWith(text: string | null): Document {
  return {
    getElementById: (id: string) => (id === HERO_SEED_ELEMENT_ID && text !== null ? { textContent: text } : null),
  } as unknown as Document;
}

describe("selectHeroSeedSpots", () => {
  it("keeps only curated reel spots with a responsive photo of our own, capped", () => {
    const flat: HeroSeedSpot = { id: "flat", image: { url: `${BLOB}/flat.jpg`, width: 1920, hero_reel: true } };
    const spots = [hosted("a"), hosted("b", false), flat, unsplash("u"), hosted("c"), hosted("d"), hosted("e")];

    const seed = selectHeroSeedSpots(spots, () => 0.5);

    expect(seed).toHaveLength(HERO_SEED_COUNT);
    expect(seed.every((item) => ["a", "c", "d", "e"].includes(item.id))).toBe(true);
  });

  it("never seeds hotlinked photos, which must stay on the provider's CDN", () => {
    expect(selectHeroSeedSpots([unsplash("a"), unsplash("b")])).toEqual([]);
  });

  it("returns nothing when no photo is curated", () => {
    expect(selectHeroSeedSpots([hosted("a", false)])).toEqual([]);
  });

  it("embeds exactly the fixed start photos, in their order, hotlinked included", () => {
    const withSlug = (spot: HeroSeedSpot, slug: string) => ({ ...spot, slug });
    const spots = [
      hosted("x"),
      withSlug(hosted("barra"), "gran-canaria-las-palmas-la-barra"),
      withSlug(unsplash("majanicho"), "fuerteventura-majanicho"),
      hosted("y"),
      withSlug(hosted("somo"), "cantabria-somo"),
    ];

    expect(selectHeroSeedSpots(spots).map((spot) => spot.id)).toEqual(["somo", "majanicho", "barra"]);
    expect(HERO_START_SLUGS).toHaveLength(HERO_SEED_COUNT);
  });

  it("skips a start photo that left the reel and keeps the others", () => {
    const spots = [
      { ...hosted("somo", false), slug: "cantabria-somo" },
      { ...hosted("barra"), slug: "gran-canaria-las-palmas-la-barra" },
      hosted("x"),
    ];

    expect(selectHeroSeedSpots(spots).map((spot) => spot.id)).toEqual(["barra"]);
  });
});

describe("heroSeedSrcSet", () => {
  it("matches the srcset HeroImage renders, so the preload is reused", () => {
    const spot = unsplash("a");
    expect(heroSeedSrcSet(spot)).toBe(hotlinkSrcSet(spot.image!.url!, "unsplash"));
  });

  it("ignores relative or missing URLs", () => {
    expect(heroSeedSrcSet({ id: "x", image: { url: "/media/a.jpg", width: 1920 } })).toBeUndefined();
    expect(heroSeedSrcSet({ id: "x" })).toBeUndefined();
  });
});

describe("heroSeedUrl", () => {
  const origin = "https://surfwinddata.com";

  it("serves the build's same-origin copy when there is one", () => {
    const spot = hosted("a");
    spot.image!.seed_path = "/hero-seed/a-responsive-480_768_1280.avif";

    expect(heroSeedUrl(spot, origin)).toBe(`${origin}/hero-seed/a-responsive-480_768_1280.avif`);
    expect(heroSeedSrcSet(spot, origin)).toBe(
      hostedSrcSet(`${origin}/hero-seed/a-responsive-480_768_1280.avif`, 1920),
    );
  });

  it("falls back to the stored photo for a missing or foreign seed path", () => {
    const spot = hosted("a");
    expect(heroSeedUrl(spot, origin)).toBe(spot.image!.url);
    for (const bad of ["https://evil.example/x.avif", "/hero-seed/../x.avif", "/elsewhere/x.avif", "//evil.example/x"]) {
      spot.image!.seed_path = bad;
      expect(heroSeedUrl(spot, origin)).toBe(spot.image!.url);
    }
  });
});

describe("serializeHeroSeed / readHeroSeed", () => {
  it("round-trips and cannot close the script element", () => {
    const spot = { ...unsplash("a"), name: "</script><b>" } as HeroSeedSpot;
    const text = serializeHeroSeed([spot]);

    expect(text).not.toContain("</script>");
    expect(readHeroSeed(documentWith(text))).toEqual([spot]);
  });

  it("treats a missing or malformed seed as empty", () => {
    expect(readHeroSeed(documentWith(null))).toEqual([]);
    expect(readHeroSeed(documentWith("{not json"))).toEqual([]);
    expect(readHeroSeed(documentWith("{}"))).toEqual([]);
  });
});
