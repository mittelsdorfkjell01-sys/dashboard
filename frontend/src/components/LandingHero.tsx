import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import HeroImage from "./HeroImage";
import { spotPath } from "../lib/spotRoutes";
import { PinIcon } from "../lib/icons";
import { hostedSrcSet, hotlinkSrcSet } from "../lib/heroSource";
import type { Spot } from "../lib/types";
import type { SpotSummary } from "../lib/api";
import { adaptSpot } from "../lib/adapt";
import {
  chosenHeroSeed,
  heroSeedUrl,
  isHeroStartSpot,
  LANDING_HERO_SIZES,
  REEL_CACHE_KEY,
  removeBootHero,
} from "../lib/landingHeroSeed";
import { t } from "i18next";

const ADVANCE_MS = 60000;

// The curated reel is persisted (REEL_CACHE_KEY) so a returning visitor paints
// a real hero immediately while `/spots/landing` revalidates it. A first visit
// starts from the photo the bootstrap chose from the build-time seed.

function loadCachedReel(): Spot[] {
  try {
    const raw = localStorage.getItem(REEL_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Spot[]) : [];
  } catch {
    return [];
  }
}

function saveCachedReel(slides: Spot[]): void {
  try {
    localStorage.setItem(REEL_CACHE_KEY, JSON.stringify(slides));
  } catch {
    /* private browsing / quota — the reel still works for this session */
  }
}

/** Deterministic Fisher–Yates shuffle. A fixed per-mount seed gives a fresh
 * order on each page load while staying stable across re-renders — and, because
 * it depends only on the seed and the input order, the swap from the cached reel
 * to the freshly fetched one (same spots, same order) keeps the same sequence,
 * so the hero on screen never jumps when the live list arrives. */
function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const result = [...items];
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** Hosted photo files are content-hashed, so an equal file name is the same
 * photo whichever origin serves it. */
function sameFileName(a?: string | null, b?: string | null): boolean {
  const name = (url?: string | null) => url?.split(/[?#]/)[0].split("/").pop();
  return Boolean(a && b) && name(a) === name(b);
}

/** Pick the first responsive image from this visit's shuffled reel,
 * preferring one of the fixed start photos (HERO_START_SLUGS). A `leadId`
 * (the photo already on screen from the build-time seed) stays first while it
 * is still part of the reel, so the live list never swaps it. */
export function orderLandingHeroSlides(
  slides: readonly Spot[],
  seed: number,
  leadId?: string,
): Spot[] {
  if (slides.length <= 1) return [...slides];
  const responsiveIds = new Set(
    slides.filter(hasResponsiveHeroDelivery).map((spot) => spot.id),
  );
  const shuffled = shuffleWithSeed(slides, seed);
  const lead = leadId ? shuffled.find((spot) => spot.id === leadId) : undefined;
  const first =
    lead && responsiveIds.has(lead.id)
      ? lead
      : shuffled.find((spot) => responsiveIds.has(spot.id) && isHeroStartSpot(spot.slug)) ??
        shuffled.find((spot) => responsiveIds.has(spot.id));
  return first
    ? [first, ...shuffled.filter((spot) => spot.id !== first.id)]
    : shuffled;
}

/** The admin selection is authoritative: unselected hero images must never
 * leak into the landing reel, including when the selection is empty. */
export function selectLandingHeroSlides(spots: Spot[]): Spot[] {
  return spots.filter((spot) => Boolean(spot.hero && spot.heroReel));
}

/** A full-screen reel image must have a width-aware delivery path. Old hosted
 * hero URLs predate responsive derivatives and can weigh several megabytes;
 * showing the brand field is preferable to making one of those the LCP. */
export function hasResponsiveHeroDelivery(spot: Spot): boolean {
  if (!spot.hero) return false;
  if (spot.heroDelivery === "hotlinked") {
    return Boolean(hotlinkSrcSet(spot.hero, spot.heroCredit?.provider));
  }
  return Boolean(hostedSrcSet(spot.hero, spot.heroWidth));
}

/**
 * Landing hero. Instead of one static photo, this rotates on its own through
 * real spot heroes: each fills the whole hero screen with the same full-bleed
 * `object-cover` crop the page always used (never a 21:9 letterbox), so the
 * background reads as a live window into the catalogue.
 *
 * The reel runs automatically and is deliberately non-interactive — it can't be
 * swiped or clicked. The only control is a small text CTA at the bottom-right
 * that jumps to whichever spot is currently on screen.
 *
 * Holds the brand field when no selected spot carries a usable image (e.g. a
 * fresh seed database or an intentionally empty selection).
 */
export default function LandingHero({ spots }: {
  spots: Spot[];
  ready?: boolean;
}) {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduce(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  // A fresh order every load (see shuffleWithSeed), fixed for this mount so the
  // reel never reshuffles under the auto-advance.
  const [seed] = useState(() => Math.floor(Math.random() * 0x100000000));

  // Every hero photo explicitly curated in the admin Hero tab enters the reel.
  // An empty selection deliberately uses the static brand hero.
  const liveSlides = useMemo(
    () => selectLandingHeroSlides(spots),
    [spots],
  );

  // Read the persisted reel once at mount, as an instant fallback while the live
  // catalogue is still in flight.
  const cachedSlidesRef = useRef<Spot[] | null>(null);
  if (cachedSlidesRef.current === null) {
    cachedSlidesRef.current = selectLandingHeroSlides(loadCachedReel());
  }
  // First visit: the photo the bootstrap already preloads from the build-time
  // seed (null when a cached reel exists or the build carried no seed).
  const [seedSlide] = useState<Spot | null>(() => {
    const seedSpot = chosenHeroSeed();
    if (!seedSpot) return null;
    const slide = adaptSpot(seedSpot as unknown as SpotSummary);
    // The build's same-origin copy when there is one: the URL the boot layer
    // already loaded, so the browser reuses it.
    const hero = heroSeedUrl(seedSpot) ?? slide.hero;
    return hero && slide.heroReel ? { ...slide, hero } : null;
  });

  // Persist even an empty selection so a cleared reel does not survive in the
  // browser cache. Before the catalogue arrives, keep the previous reel for LCP.
  useEffect(() => {
    if (spots.length > 0) saveCachedReel(liveSlides);
  }, [liveSlides, spots.length]);

  const slides = useMemo(() => {
    const cached = cachedSlidesRef.current!;
    // The live record of the seed spot names the remote photo; keep showing
    // the copy already on screen instead of downloading the same photo again.
    const live = seedSlide
      ? liveSlides.map((slide) =>
          slide.id === seedSlide.id && sameFileName(slide.hero, seedSlide.hero)
            ? { ...slide, hero: seedSlide.hero }
            : slide,
        )
      : liveSlides;
    const source =
      spots.length > 0
        ? live
        : cached.length > 0 || !seedSlide
          ? cached
          : [seedSlide];
    return orderLandingHeroSlides(source, seed, seedSlide?.id);
  }, [liveSlides, seed, seedSlide, spots.length]);
  const count = slides.length;
  const [index, setIndex] = useState(0);
  const [preloadNeighbours, setPreloadNeighbours] = useState(false);

  // Protect the initial LCP request and the first browsing interaction: the
  // active hero is the only full-screen image mounted for almost the complete
  // 60-second dwell. Warm adjacent slides shortly before the first transition,
  // not 500 ms after load, when they used to compete with card thumbnails and
  // made the page transfer several extra megabytes while still idle.
  useEffect(() => {
    if (count <= 1) return;
    const timer = window.setTimeout(
      () => setPreloadNeighbours(true),
      ADVANCE_MS - 5000,
    );
    return () => window.clearTimeout(timer);
  }, [count]);

  // Hand over from the bootstrap's pre-React hero layer: drop it once this
  // component's first photo is decoded (same image, so nothing visibly
  // changes), or at once when there is no photo to show.
  const heroBaseRef = useRef<HTMLDivElement | null>(null);
  const firstSlideId = slides[0]?.id;
  useEffect(() => {
    const img = heroBaseRef.current?.querySelector("img");
    if (!img) {
      if (spots.length > 0) removeBootHero();
      return;
    }
    let cancelled = false;
    const done = () => {
      if (!cancelled) removeBootHero();
    };
    const decoded = () => void img.decode().then(done, done);
    if (img.complete) {
      decoded();
    } else {
      img.addEventListener("load", decoded, { once: true });
      img.addEventListener("error", done, { once: true });
    }
    return () => {
      cancelled = true;
      img.removeEventListener("load", decoded);
      img.removeEventListener("error", done);
    };
  }, [firstSlideId, spots.length]);

  // Keep the index valid if the slide set shrinks between renders.
  useEffect(() => {
    if (index >= count && count > 0) setIndex(0);
  }, [count, index]);

  // Auto-advance — always on; off only for reduced-motion or a single slide.
  useEffect(() => {
    if (reduce || count <= 1) return;
    const timer = window.setInterval(
      () => setIndex((i) => (i + 1) % count),
      ADVANCE_MS,
    );
    return () => window.clearInterval(timer);
  }, [reduce, count]);

  if (count === 0) {
    // Keep the hero on its brand field until the chosen reel image is known;
    // this avoids flashing a fixed placeholder photo before the random slide.
    return (
      <>
        <div className="absolute inset-0 z-0 hero-reel-gradient" aria-hidden />
        <HeaderWash />
      </>
    );
  }

  const current = slides[Math.min(index, count - 1)];

  return (
    <>
      {/* Background reel — decorative and non-interactive (pointer-events-none),
          so there's nothing to swipe or click; the CTA carries the only link.
          A brand-dark base sits under it so nothing white shows through in the
          instant before the first selected hero decodes. */}
      <div
        ref={heroBaseRef}
        className={`pointer-events-none absolute inset-0 z-0 select-none ${
          "hero-reel-base"
        }`}
        aria-hidden
      >
        {slides.map((s, i) => {
          const active = i === index;
          // Mount only the active slide and its two neighbours (wrap-aware), so
          // the browser preloads what's next without holding 12 full-screen
          // photos in the DOM at once.
          const near =
            active ||
            (preloadNeighbours &&
              (i === (index + 1) % count ||
                i === (index - 1 + count) % count));
          if (!near) return null;
          return (
            // Static background: only a cross-fade between slides, no motion
            // on the image itself (no Ken Burns zoom/pan).
            <div
              key={s.id}
              className={`absolute inset-0 transition-opacity ease-brand ${
                active ? "opacity-100" : "opacity-0"
              } ${reduce ? "duration-base" : "duration-[1200ms]"}`}
            >
              <HeroImage
                src={s.hero!}
                alt=""
                delivery={s.heroDelivery}
                provider={s.heroCredit?.provider}
                focal={s.heroFocal}
                focalMobile={s.heroFocalMobile}
                rotation={s.heroRotation}
                width={s.heroWidth}
                sizes={LANDING_HERO_SIZES}
                priority={active}
                className="absolute inset-0 h-full w-full object-cover"
              />
            </div>
          );
        })}
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-[rgba(36,28,23,0.35)]" />
      </div>

      <HeaderWash />

      {/* CTA — a small frosted map-pin button that links to the spot on screen.
          No visible name (the spot name stays as the accessible label); just the
          pin, aligned to the same content column as the header. */}
      <HeroSpotLink to={spotPath(current)} label={t("search.toSpot", { name: current.name })} />
    </>
  );
}

function HeroSpotLink({ to, label }: { to: string; label: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-12 z-20 sm:bottom-16">
      <div className="mx-auto flex max-w-page px-4 sm:px-10">
        <Link
          to={to}
          aria-label={label}
          className="pointer-events-auto grid h-8 w-8 place-items-center rounded-full border border-white/25 bg-black/55 text-white shadow-float transition-colors hover:bg-black/65 active:scale-[0.97] sm:bg-black/25 sm:backdrop-blur-md sm:hover:bg-black/35"
        >
          <PinIcon className="text-ui" />
        </Link>
      </div>
    </div>
  );
}

/**
 * The white fade across the top of the hero, under the header bar. The
 * header's tagline, wordmark and burger are brand-dark on every hero
 * (`.on-hero-ink`); the curated reel cannot guarantee contrast for that on
 * its own (a night shot or dark water swallows dark type). The fade runs out
 * well before the hero's search, so it reads as haze over the top of the
 * photo, not as a bar. Removed on 2026-12-05, restored on owner request
 * 2026-12-06.
 *
 * Above the reel (z-0), below the hero CTA (z-20) and the fixed header;
 * non-interactive.
 */
function HeaderWash() {
  return (
    <div
      aria-hidden
      className="hero-top-wash pointer-events-none absolute inset-x-0 top-0 z-10 h-36 sm:h-44"
    />
  );
}
