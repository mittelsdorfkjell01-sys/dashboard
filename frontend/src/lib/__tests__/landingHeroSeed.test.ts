import { describe, expect, it } from "vitest";
import { hotlinkSrcSet } from "../heroSource";
import {
  HERO_SEED_COUNT,
  HERO_SEED_ELEMENT_ID,
  heroSeedSrcSet,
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

function documentWith(text: string | null): Document {
  return {
    getElementById: (id: string) => (id === HERO_SEED_ELEMENT_ID && text !== null ? { textContent: text } : null),
  } as unknown as Document;
}

describe("selectHeroSeedSpots", () => {
  it("keeps only curated reel spots with a responsive photo, capped", () => {
    const wikimedia: HeroSeedSpot = {
      id: "wiki",
      image: { url: "https://upload.wikimedia.org/x.jpg", delivery: "hotlinked", provider: "wikimedia", hero_reel: true },
    };
    const spots = [unsplash("a"), unsplash("b", false), wikimedia, unsplash("c"), unsplash("d"), unsplash("e")];

    const seed = selectHeroSeedSpots(spots, () => 0.5);

    expect(seed).toHaveLength(HERO_SEED_COUNT);
    expect(seed.every((item) => ["a", "c", "d", "e"].includes(item.id))).toBe(true);
  });

  it("returns nothing when no photo is curated", () => {
    expect(selectHeroSeedSpots([unsplash("a", false)])).toEqual([]);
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
