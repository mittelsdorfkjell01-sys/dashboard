import { describe, expect, it } from "vitest";
import {
  hasResponsiveHeroDelivery,
  orderLandingHeroSlides,
  selectLandingHeroSlides,
} from "../LandingHero";
import type { Spot } from "../../lib/types";

function spot(id: string, overrides: Partial<Spot> = {}): Spot {
  return {
    id,
    name: `Spot ${id}`,
    region: "Testregion",
    wind: 0,
    tags: [],
    image: `/hero-${id}.jpg`,
    hero: `/hero-${id}.jpg`,
    ...overrides,
  };
}

describe("selectLandingHeroSlides", () => {
  it("includes only hero images explicitly selected in the admin reel", () => {
    const slides = selectLandingHeroSlides([
      spot("selected", { heroReel: true }),
      spot("not-selected", { heroReel: false }),
      spot("legacy-without-flag"),
    ]);

    expect(slides.map((slide) => slide.id)).toEqual(["selected"]);
  });

  it("returns an empty reel when no image is selected", () => {
    expect(selectLandingHeroSlides([spot("a"), spot("b", { heroReel: false })])).toEqual([]);
  });

  it("includes every selected spot that has a hero", () => {
    const selected = Array.from({ length: 18 }, (_, index) =>
      spot(String(index), { heroReel: true }),
    );
    selected.unshift(spot("missing-image", { hero: undefined, heroReel: true }));

    const slides = selectLandingHeroSlides(selected);

    expect(slides).toHaveLength(18);
    expect(slides.some((slide) => slide.id === "missing-image")).toBe(false);
  });
});

describe("hasResponsiveHeroDelivery", () => {
  it("accepts hosted responsive sets and resizable provider URLs", () => {
    expect(hasResponsiveHeroDelivery(spot("hosted", {
      hero: "/media/images/hash-responsive-480_1280.avif",
      heroWidth: 1920,
      heroDelivery: "hosted",
    }))).toBe(true);
    expect(hasResponsiveHeroDelivery(spot("unsplash", {
      hero: "https://images.unsplash.com/photo-123",
      heroDelivery: "hotlinked",
      heroCredit: { provider: "unsplash" },
    }))).toBe(true);
  });

  it("rejects legacy full-size hosted heroes from the landing LCP", () => {
    expect(hasResponsiveHeroDelivery(spot("legacy", {
      hero: "/media/spots/legacy/hero-old.avif",
      heroWidth: 3840,
      heroDelivery: "hosted",
    }))).toBe(false);
  });
});

describe("orderLandingHeroSlides", () => {
  it("randomizes the first responsive image per seed and retains every curated slide", () => {
    const remote = spot("remote", {
      hero: "https://images.unsplash.com/photo-123",
      heroDelivery: "hotlinked",
      heroCredit: { provider: "unsplash" },
    });
    const hosted = spot("hosted", {
      hero: "/media/images/hash-responsive-480_1280.avif",
      heroWidth: 1920,
      heroDelivery: "hosted",
    });

    const slides = [remote, hosted];
    const ordered = orderLandingHeroSlides(slides, 123);

    expect(ordered).toEqual(orderLandingHeroSlides(slides, 123));
    expect(ordered.map((item) => item.id).sort()).toEqual(["hosted", "remote"]);
    expect(new Set(Array.from({ length: 32 }, (_, seed) => orderLandingHeroSlides(slides, seed)[0].id))).toEqual(
      new Set(["hosted", "remote"]),
    );
  });
});

describe("orderLandingHeroSlides with a seeded lead", () => {
  const responsive = (id: string) =>
    spot(id, {
      hero: `https://images.unsplash.com/photo-${id}`,
      heroDelivery: "hotlinked",
      heroCredit: { provider: "unsplash" },
    });

  it("keeps the photo already on screen first when the live reel arrives", () => {
    const live = ["a", "b", "c", "d"].map(responsive);
    for (let seed = 0; seed < 16; seed += 1) {
      const ordered = orderLandingHeroSlides(live, seed, "c");
      expect(ordered[0].id).toBe("c");
      expect(ordered.map((item) => item.id).sort()).toEqual(["a", "b", "c", "d"]);
    }
  });

  it("falls back to the random order when the lead left the reel", () => {
    const live = ["a", "b"].map(responsive);
    expect(orderLandingHeroSlides(live, 7, "gone")).toEqual(orderLandingHeroSlides(live, 7));
  });
});

describe("LandingHero before the catalogue arrives", () => {
  const selected = spot("selected", {
    name: "Gewählt",
    heroReel: true,
    heroDelivery: "hotlinked",
    hero: "https://images.unsplash.com/photo-selected",
    heroCredit: { provider: "unsplash" } as Spot["heroCredit"],
  });

  async function renderLandingHero(spots: Spot[]) {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { MemoryRouter } = await import("react-router-dom");
    const { default: LandingHero } = await import("../LandingHero");
    const g = globalThis as Record<string, unknown>;
    const previous = { localStorage: g.localStorage };
    g.localStorage = { getItem: () => null, setItem: () => undefined };
    try {
      return renderToStaticMarkup(
        <MemoryRouter>
          <LandingHero spots={spots} />
        </MemoryRouter>,
      );
    } finally {
      g.localStorage = previous.localStorage;
    }
  }

  it("shows the neutral hero field until the chosen reel image is available", async () => {
    const html = await renderLandingHero([]);
    expect(html).toContain("hero-reel-gradient");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Zum Spot Baleal");
  });

  it("renders the curated reel over its brand base", async () => {
    const html = await renderLandingHero([selected]);
    expect(html).toContain("photo-selected");
    expect(html).toContain("Zum Spot Gewählt");
    // Phones ask for at most the 768 px step (256 css px x 3), also on 3x screens.
    expect(html).toContain('sizes="(max-width: 639px) 256px, 100vw"');
    expect(html).not.toContain("Zum Spot Baleal");
    expect(html).toContain("hero-reel-base");
  });

  it("shows the brand field for a deliberately empty selection", async () => {
    const unselected = { ...selected, heroReel: false };
    const html = await renderLandingHero([unselected]);
    expect(html).not.toContain("Zum Spot Baleal");
    expect(html).toContain("hero-reel-gradient");
  });
});
