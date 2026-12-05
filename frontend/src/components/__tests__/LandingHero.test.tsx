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

  it("ignores selected spots without a usable hero and caps the reel", () => {
    const selected = Array.from({ length: 14 }, (_, index) =>
      spot(String(index), { heroReel: true }),
    );
    selected.unshift(spot("missing-image", { hero: undefined, heroReel: true }));

    const slides = selectLandingHeroSlides(selected);

    expect(slides).toHaveLength(12);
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
  it("uses a responsive hosted image first and retains every curated slide", () => {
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

    const ordered = orderLandingHeroSlides([remote, hosted], 123);

    expect(ordered[0].id).toBe("hosted");
    expect(ordered.map((item) => item.id).sort()).toEqual(["hosted", "remote"]);
  });
});

describe("LandingHero with the static boot photo", () => {
  // landing.html paints a fixed Baleal photo before React mounts. It may only
  // bridge loading; the admin selection must take over afterwards.
  const selected = spot("selected", {
    name: "Gewählt",
    heroReel: true,
    heroDelivery: "hotlinked",
    hero: "https://images.unsplash.com/photo-selected",
    heroCredit: { provider: "unsplash" } as Spot["heroCredit"],
  });

  async function renderWithBoot(props: { spots: Spot[]; ready: boolean }) {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { MemoryRouter } = await import("react-router-dom");
    const { default: LandingHero } = await import("../LandingHero");
    const g = globalThis as Record<string, unknown>;
    const previous = { document: g.document, localStorage: g.localStorage };
    g.document = { getElementById: (id: string) => (id === "landing-boot-hero" ? {} : null) };
    g.localStorage = { getItem: () => null, setItem: () => undefined };
    try {
      return renderToStaticMarkup(
        <MemoryRouter>
          <LandingHero {...props} />
        </MemoryRouter>,
      );
    } finally {
      g.document = previous.document;
      g.localStorage = previous.localStorage;
    }
  }

  it("keeps the boot photo only while no selection is known", async () => {
    const html = await renderWithBoot({ spots: [], ready: false });
    expect(html).toContain("Zum Spot Baleal");
    expect(html).not.toContain("<img");
  });

  it("hands over to the curated reel once the selection is known", async () => {
    const html = await renderWithBoot({ spots: [selected], ready: true });
    expect(html).toContain("photo-selected");
    expect(html).toContain("Zum Spot Gewählt");
    expect(html).not.toContain("Zum Spot Baleal");
    // No dark base: the first slide fades in over the boot photo.
    expect(html).not.toContain("hero-reel-base");
  });

  it("drops the boot photo for a deliberately empty selection", async () => {
    const unselected = { ...selected, heroReel: false };
    const html = await renderWithBoot({ spots: [unselected], ready: true });
    expect(html).not.toContain("Zum Spot Baleal");
    expect(html).toContain("hero-reel-gradient");
  });
});
