import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { INCLUDE_ADMIN } from "../lib/target";
import { SearchIcon } from "../lib/icons";
import { Wordmark } from "./ui";
import AccountMenu from "./AccountMenu";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { createSearchMorph, followProgress, MORPH_RANGE, WORDMARK_RANGE, WORDMARK_SMOOTH_MS, wordmarkMorphTransform } from "../lib/searchMorph";
import { useTranslation } from "react-i18next";

const SearchBar = lazy(() => import("./SearchBar"));

/**
 * Top bar for the hero pages. By default it's transparent and absolute over the
 * hero (spot/region pages keep this). With `sticky`, it's fixed and turns into a
 * solid, slightly smaller sticky bar once the hero is scrolled past (~half a
 * viewport) — a translucent surface appears and the padding tightens. On the
 * landing the hero search turns into the header control with the finger
 * ("Scroll-Morph", 2026-12-25, see lib/searchMorph): on desktop into the
 * compact SearchBar pill, on phones into the bare lupe. The wordmark rides the
 * same progress from the hero centre to its docked place.
 */
export default function LandingHeader({
  left,
  width = "wide",
  sticky = false,
  mobileSpotControls = false,
  onMobileSearch,
  onLight = false,
  showMenu = false,
  onDockedChange,
  heroless = false,
}: {
  left?: ReactNode;
  /** `"body"` snaps the bar to the 1180px content column (spot page). */
  width?: "wide" | "body";
  /** Fixed bar that solidifies + shrinks on scroll (landing). */
  sticky?: boolean;
  /** Reduce the mobile spot hero chrome to back + menu only. */
  mobileSpotControls?: boolean;
  /** The account/burger menu lives on the landing page only. */
  showMenu?: boolean;
  /** Landing only: once scrolled, a compact search pill docks into the header
   *  (mobile), replacing the wordmark next to the menu. Tapping it fires this. */
  onMobileSearch?: (trigger: HTMLButtonElement) => void;
  /** The bar sits on the light page instead of the dark hero (legal, 404,
   *  error/not-found states). Switches the white hero tagline to a readable
   *  ink token so it doesn't vanish and fail colour contrast. */
  onLight?: boolean;
  /** Landing only: reports the single dock point, so the page hides its hero
   *  search at the exact moment the fold into the header begins. */
  onDockedChange?: (docked: boolean) => void;
  /** Landing pages without the hero (page 2 on, 2026-12-27): the bar is
   *  docked from the start, as if the hero were already scrolled past. */
  heroless?: boolean;
}) {
  const { t } = useTranslation();
  // One scroll-linked `progress` (0 → 1 over the last MORPH_RANGE px before
  // the header line) drives the search morph, the wordmark, the surface and
  // the padding tightening. `docked` flips at the header line itself, where
  // the header controls take over from the hero search.
  // Desktop: the drawn progress goes straight to the DOM as
  // `--header-progress` (surface, tagline, padding); React only hears whether
  // the morph has begun (to mount the header pill), not every frame
  // (2026-12-27: the per-frame header render made the morph stutter).
  const [morphBegun, setMorphBegun] = useState(false);
  const [docked, setDocked] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const desktop = useDesktopViewport();
  // The wordmark is one element pinned to the header's left edge. Over the
  // hero it is translated right to sit centred at its large size; with the
  // morph it slides left and scales down to the docked size, which it then
  // takes for real (no transform at rest). Two hidden, inaccessible measuring
  // copies give the centring distance and the large → docked scale.
  const rowRef = useRef<HTMLDivElement>(null);
  const heroWordmarkMeasureRef = useRef<HTMLSpanElement>(null);
  const dockWordmarkMeasureRef = useRef<HTMLSpanElement>(null);
  const gliderRef = useRef<HTMLAnchorElement>(null);
  const glide = useRef({ centerX: 0, dockScale: 1 });
  const wordmarkProgress = useRef(0);
  const drawWordmark = useRef(() => {
    const glider = gliderRef.current;
    if (glider) {
      glider.style.transform = wordmarkMorphTransform(
        wordmarkProgress.current,
        glide.current.centerX,
        glide.current.dockScale,
      );
    }
  }).current;
  useLayoutEffect(() => {
    if (!sticky) return;
    const measure = () => {
      const row = rowRef.current;
      const heroWordmark = heroWordmarkMeasureRef.current;
      const dockWordmark = dockWordmarkMeasureRef.current;
      if (!row || !heroWordmark || !dockWordmark) return;
      glide.current = {
        centerX: Math.max(0, (row.clientWidth - heroWordmark.offsetWidth) / 2),
        dockScale: heroWordmark.offsetWidth ? dockWordmark.offsetWidth / heroWordmark.offsetWidth : 1,
      };
      drawWordmark();
    };
    measure();
    window.addEventListener("resize", measure);
    // Re-measure once the wordmark's webfont loads (fallback: a timer).
    const timer = window.setTimeout(measure, 400);
    document.fonts?.ready.then(measure).catch(measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.clearTimeout(timer);
    };
  }, [sticky, desktop, drawWordmark]);
  // The morph's header target: the bare lupe on phones, the compact pill's
  // button on desktop (lazy, so it may not be there on the first frames).
  const mobileTargetRef = useRef<HTMLButtonElement>(null);
  const desktopTargetRef = useRef<HTMLDivElement>(null);
  const desktopRef = useRef(desktop);
  desktopRef.current = desktop;
  useEffect(() => {
    if (!sticky) return;
    const TRIGGER_Y = 84; // ≈ the header bar's bottom edge in viewport px
    const sentinel = heroless ? null : document.querySelector<HTMLElement>("[data-landing-header-sentinel]");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const morph = createSearchMorph(
      () => (desktopRef.current
        ? desktopTargetRef.current?.querySelector<HTMLElement>("button") ?? null
        : mobileTargetRef.current),
      desktopRef.current ? "pill" : "glyph",
    );

    let frame = 0;
    let waits = 0;
    // What is drawn follows the scroll smoothly (2026-12-26): the targets
    // come from the scroll position, the shown values glide after them.
    let shown = -1;
    let shownMark = -1;
    let last = 0;
    const update = (now = performance.now()) => {
      frame = 0;
      const top = sentinel?.getBoundingClientRect().top;
      const rest = top != null ? top + window.scrollY - TRIGGER_Y : 0;
      // On a short window the bar rests closer than the range to the line:
      // the morph then spans the whole way from its resting place, so it never
      // starts out half-morphed at the top of the page.
      const progressOver = (span: number) => {
        const range = top != null ? Math.max(1, Math.min(span, rest)) : span;
        return top != null
          ? (TRIGGER_Y + range - top) / range
          : (window.scrollY - (window.innerHeight * 0.5 - span)) / span;
      };
      const raw = progressOver(MORPH_RANGE);
      const atLine = heroless || (top != null ? top <= TRIGGER_Y : window.scrollY > window.innerHeight * 0.5);
      // Reduced motion: no morph, the hand-off happens in one step at the line.
      const target = atLine ? 1 : reduce.matches ? 0 : Math.min(1, Math.max(0, raw));
      const markTarget = atLine ? 1 : reduce.matches ? 0 : Math.min(1, Math.max(0, progressOver(WORDMARK_RANGE)));
      const dt = last ? now - last : 0;
      last = now;
      const first = shown < 0 || reduce.matches;
      shown = first ? target : followProgress(shown, target, dt);
      shownMark = first ? markTarget : followProgress(shownMark, markTarget, dt, WORDMARK_SMOOTH_MS);
      const moving = shown !== target || shownMark !== markTarget;
      // The header control takes over once the drawn morph has arrived.
      const isDocked = shown >= 1;
      // The desktop pill mounts with the morph's first frame and its chunk
      // is lazy: until it is laid out, try again on the next frames.
      const placed = top == null || morph.apply(shown, top);
      if (!placed && waits < 60) {
        waits += 1;
      } else {
        waits = 0;
      }
      wordmarkProgress.current = shownMark;
      drawWordmark();
      // Desktop draws surface, tagline and padding from `--header-progress`;
      // React re-renders at the morph's start and the dock flip alone.
      if (desktopRef.current) {
        const drawn = atLine ? 1 : shown;
        headerRef.current?.style.setProperty("--header-progress", String(drawn));
        const surface = surfaceRef.current;
        if (surface) {
          // The frost only while the surface is still see-through, at one
          // fixed radius: re-blurring at a new radius every frame is costly.
          const frosted = drawn > 0 && drawn < 1 / 3;
          if (frosted !== ("frost" in surface.dataset)) {
            if (frosted) surface.dataset.frost = "";
            else delete surface.dataset.frost;
          }
          if ((drawn > 0) === ("off" in surface.dataset)) {
            if (drawn > 0) delete surface.dataset.off;
            else surface.dataset.off = "";
          }
        }
        setMorphBegun(drawn > 0);
      }
      setDocked(isDocked);
      if (moving || waits) schedule();
      else last = 0;
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update(performance.now());
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
      morph.reset();
    };
  }, [sticky, desktop, drawWordmark, heroless]);

  useEffect(() => {
    onDockedChange?.(docked);
  }, [docked, onDockedChange]);

  // Target visibility: instant both ways — shown and clickable the moment the
  // bar docks, gone the moment it un-docks.
  const targetStyle = (): CSSProperties => ({
    opacity: docked ? 1 : 0,
    pointerEvents: docked ? "auto" : "none",
  });

  // The frosted surface: desktop ramps with `--header-progress` (written by
  // the scroll frame, frost and `data-off` too); mobile is a 0/1 driven by
  // `docked` and eased by the touch-only CSS transition on the element.

  // On the landing the bar starts out on the hero photo and only later hardens
  // into the opaque surface. While it is on the photo, its ink is theme-fixed
  // brand-dark (`.on-hero-ink`) rather than the old white-on-photo treatment:
  // white vanished on bright heroes, and the theme ink would vanish in dark
  // mode, so the bar stays dark on every image in both themes, over the white
  // fade the hero lays under it (`.hero-top-wash`, back since 2026-12-06).
  // Once docked the bar is a normal themed surface again and the themed ink
  // is the correct colour.
  const onHero = sticky && !docked;
  const heroInk = onHero ? "on-hero-ink" : "";
  // The bar normally sits at `z-header` (1000), below the landing's hero search
  // bar (`z-modal`). The account dropdown is a child of the bar, so it cannot
  // escape that layer on its own and the search bar painted straight over it.
  // Lift the whole bar into the menu layer for as long as the dropdown is out.
  const [menuOpen, setMenuOpen] = useState(false);

  const innerWidth = width === "body" ? "max-w-page sm:px-8" : "max-w-page sm:px-10";

  return (
    <header
      ref={headerRef}
      className={`${sticky ? "fixed" : "absolute"} pointer-events-none inset-x-0 top-0 bg-transparent ${menuOpen ? "z-menu" : "z-header"}`}
    >
      {/* The hero header hardens into the same opaque material as the results
          header. Desktop ramps its opacity/blur with scroll; on touch it is a
          0/1 that the CSS transition (see index.css `[data-mobile-solid-header]`)
          eases over its own duration when `docked` flips. */}
      {sticky && (
        desktop ? (
          <div
            ref={surfaceRef}
            aria-hidden
            className="landing-header-surface absolute inset-0 bg-surface"
            data-off=""
          />
        ) : (
          <div
            aria-hidden
            className="absolute inset-0 bg-surface"
            style={{ opacity: docked ? 1 : 0 }}
            // Hidden, not only transparent, while the bar is on the photo: iOS 26
            // Safari takes a fixed top bar's background colour for its status
            // bar, even at opacity 0, and painted a white band over the photo.
            data-off={docked ? undefined : ""}
            data-mobile-solid-header
          />
        )
      )}
      <div
        className={`relative mx-auto px-4 ${innerWidth} ${
          sticky
            ? "py-5 sm:pt-[calc(2rem-var(--header-progress,0)*0.5rem)] sm:pb-[calc(2rem-var(--header-progress,0)*1.5rem)]"
            : "pt-9 sm:pt-12"
        }`}
      >
        <div
          ref={rowRef}
          className="pointer-events-auto relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 sm:gap-4"
        >
          {/* The visible wordmark glides from the large hero role to a real
              responsive dock role. Only horizontal movement is transformed;
              the finished lockup has transform:none and real font sizes, so its
              glyphs stay on the browser's sharp text-rendering path. */}
          {sticky && (
            <>
              <span
                ref={heroWordmarkMeasureRef}
                aria-hidden
                className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap"
              >
                <Wordmark size="xl" />
              </span>
              <span
                ref={dockWordmarkMeasureRef}
                aria-hidden
                className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap"
              >
                <Wordmark size="dock" />
              </span>
              {/* Its transform is written by the scroll frame above (never by
                  React), so a re-render cannot snap it back mid-morph. */}
              <Link
                ref={gliderRef}
                to="/"
                aria-label={"surfwind data"}
                data-landing-wordmark-glider
                className={`pointer-events-auto absolute inset-y-0 left-0 z-10 flex origin-left items-center whitespace-nowrap leading-none before:absolute before:inset-x-0 before:-inset-y-4 before:content-[''] ${heroInk}`}
              >
                <Wordmark size={docked ? "dock" : "xl"} />
              </Link>
            </>
          )}

          <div className="min-w-0 justify-self-start">
            {left ?? (
              <div className="relative flex min-h-11 items-center">
                <span
                  // The sticky landing tagline is dark ink on the hero wash
                  // (see `onHero` above). Other hero pages (spot, region) keep
                  // the white-on-photo treatment — they have no wash, so dark
                  // text there would be the same problem in reverse.
                  className={`hidden select-none whitespace-nowrap text-caption font-medium uppercase tracking-caps sm:block ${
                    onLight || sticky ? "text-ink-soft" : "text-on-photo"
                  } ${heroInk}`}
                  // Gone in the first stretch of the morph, before the wordmark
                  // slides left over its place.
                  style={sticky ? { opacity: "calc(1 - min(1, var(--header-progress, 0) * 2.5))" } : undefined}
                >
                  {t("header.tagline")}
                </span>
                {/* No docked lockup here any more: the single gliding wordmark
                    above settles into this left slot on both mobile and desktop. */}
              </div>
            )}
          </div>

          {/* Center — on the sticky landing the gliding wordmark (above) owns
              this slot and glides out of it on dock; desktop then fades a compact
              search pill in here (mobile fades the lupe in on the right). Only
              non-sticky pages (legal, 404) render a static centre lockup. */}
          <div className="relative col-start-2 flex min-h-11 min-w-0 items-center justify-center justify-self-center">
            {!sticky && (
              <Link
                to="/"
                className={`min-h-11 min-w-0 select-none items-center leading-none ${
                  mobileSpotControls ? "hidden sm:flex" : "flex"
                }`}
              >
                <Wordmark size="md" />
              </Link>
            )}

            {/* Desktop: the hero bar morphs into this compact pill in the
                centre and hands over to it at the header line. Only mounted
                once the morph begins (`progress > 0`), so it is not a second,
                hidden "Suchen" control in the DOM while the hero is at rest;
                hidden, it still gives the morph its landing box. */}
            {sticky && desktop && morphBegun && (
              <div
                ref={desktopTargetRef}
                className="absolute hidden sm:block"
                style={targetStyle()}
              >
                <Suspense fallback={<div aria-hidden className="h-10 w-48 rounded-card bg-surface shadow-card" />}>
                  <SearchBar variant="pill" />
                </Suspense>
              </div>
            )}
          </div>

          {/* Mobile: a bare magnifying-glass icon — same de-chromed treatment as
              ResultsHeader's (no teal fill/box), in the ink token so it stays
              readable on the hardened white bar. The hero pill morphs into it
              and it takes over at the header line, in the same frame. */}
          {onMobileSearch && (
            <button
              ref={mobileTargetRef}
              type="button"
              onClick={(event) => onMobileSearch(event.currentTarget)}
              aria-label={t("header.openSearch")}
              style={targetStyle()}
              className="absolute left-1/2 top-1/2 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 place-items-center text-ink active:scale-[0.97] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:hidden"
            >
              <SearchIcon className="text-lead" />
            </button>
          )}

          <div className="col-start-3 flex min-w-0 items-center justify-end gap-1 sm:gap-5">
            {INCLUDE_ADMIN && (
              <Link
                to="/admin/spot/new"
                className={`hidden min-h-11 items-center text-body font-medium text-ink transition-opacity hover:opacity-70 sm:flex ${heroInk}`}
              >
                {t("header.addSpots")}
              </Link>
            )}

            {/* `onHero` only dresses the trigger: the menu it opens is a normal
                themed surface and must keep the real theme ink. */}
            {showMenu && (
              <AccountMenu bareOnMobile={mobileSpotControls} onHero={onHero} onOpenChange={setMenuOpen} />
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
