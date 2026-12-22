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
import { playSearchFold } from "../lib/searchFold";
import { useTranslation } from "react-i18next";

const SearchBar = lazy(() => import("./SearchBar"));

/**
 * Top bar for the hero pages. By default it's transparent and absolute over the
 * hero (spot/region pages keep this). With `sticky`, it's fixed and turns into a
 * solid, slightly smaller sticky bar once the hero is scrolled past (~half a
 * viewport) — a translucent surface appears and the padding tightens. On the
 * landing, once scrolled the hero search hands over to the header: on desktop
 * it folds into the compact SearchBar pill ("Zur Lupe falten", see
 * lib/searchFold; opens the expanding overlay); on mobile the hero pill fades
 * out and the bare lupe fades in (opens the full-screen sheet) — the fold is
 * desktop only since 2026-12-06.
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
}) {
  const { t } = useTranslation();
  // The hardening is a *triggered, time-based* animation, not coupled to scroll
  // distance. A single `docked` boolean flips at one point (IntersectionObserver
  // on touch, a scroll threshold on desktop); CSS transitions then play the whole
  // change — the wordmark glide and the search hand-off (mobile lupe / desktop
  // pill) — over their own fixed duration, so it looks identical whether the
  // visitor scrolls slowly or flicks fast, and the wordmark motion is now the
  // same on mobile and desktop. Desktop additionally keeps a continuous React
  // `progress` for the surface/tagline fade and the padding tightening.
  const [progress, setProgress] = useState(0);
  const [docked, setDocked] = useState(false);
  const desktop = useDesktopViewport();
  // The gliding wordmark is one element pinned to the header's left edge that
  // translates right to sit centred, then glides back on dock. `glideCenterX` is
  // the exact distance to centre the large hero size. A hidden, inaccessible
  // measuring copy keeps that width available after the visible lockup switches
  // to its real (unscaled) dock size.
  const rowRef = useRef<HTMLDivElement>(null);
  const heroWordmarkMeasureRef = useRef<HTMLSpanElement>(null);
  const [glideCenterX, setGlideCenterX] = useState(0);
  // The transform carries an 820ms transition for the dock/undock glide. But the
  // measured centre also updates once the webfont finishes loading, and we must
  // NOT let that one-time correction animate (the wordmark would visibly drift on
  // a cold load). So the transition stays off until the first measurement has
  // settled, then turns on together with the corrected value in the same commit
  // — a value change made while `transition:none` does not animate.
  const [glideReady, setGlideReady] = useState(false);
  useLayoutEffect(() => {
    if (!sticky) return;
    const measure = () => {
      const row = rowRef.current;
      const heroWordmark = heroWordmarkMeasureRef.current;
      if (!row || !heroWordmark) return;
      setGlideCenterX(Math.max(0, (row.clientWidth - heroWordmark.offsetWidth) / 2));
    };
    measure();
    window.addEventListener("resize", measure);
    // Re-measure once the wordmark's webfont loads, then arm the glide. Fall back
    // to a timer so the glide still works if `document.fonts` is unavailable.
    const arm = () => {
      measure();
      setGlideReady(true);
    };
    const timer = window.setTimeout(arm, 400);
    document.fonts?.ready.then(arm).catch(arm);
    return () => {
      window.removeEventListener("resize", measure);
      window.clearTimeout(timer);
    };
  }, [sticky, desktop]);
  useEffect(() => {
    if (!sticky) return;
    const TRIGGER_Y = 84; // ≈ the header bar's bottom edge in viewport px
    const RANGE = 96;
    const sentinel = document.querySelector<HTMLElement>("[data-landing-header-sentinel]");
    const nativeTouch = window.matchMedia("(pointer: coarse) and (hover: none)").matches;

    // Touch: one trigger, then let CSS animate. No per-frame work at all.
    if (nativeTouch && sentinel && "IntersectionObserver" in window) {
      const observer = new IntersectionObserver(
        ([entry]) => setDocked(!entry.isIntersecting),
        { rootMargin: `-${TRIGGER_Y}px 0px 0px 0px`, threshold: 0 },
      );
      observer.observe(sentinel);
      return () => observer.disconnect();
    }

    // Desktop: continuous `progress` drives the surface, tagline and padding.
    // `docked` still flips at the same single point mobile uses, so the wordmark
    // plays the *identical* triggered glide (and the search pill fades in) on
    // desktop rather than the old cross-fade between two wordmarks.
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = sentinel?.getBoundingClientRect().top;
      const raw =
        top != null
          ? (TRIGGER_Y + RANGE - top) / RANGE
          : (window.scrollY - (window.innerHeight * 0.5 - RANGE)) / RANGE;
      setProgress(Math.min(1, Math.max(0, raw)));
      setDocked(top != null ? top <= TRIGGER_Y : window.scrollY > window.innerHeight * 0.5);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [sticky]);

  useEffect(() => {
    onDockedChange?.(docked);
  }, [docked, onDockedChange]);

  // "Zur Lupe falten": on dock, an inert copy of the hero search folds onto the
  // header target (mobile lupe / desktop pill). The target itself shows at once
  // and the copy folds in *under* it (the fold layer sits below the row); only
  // the desktop pill's text label waits until the fold has landed. Un-docking is instant both ways —
  // no copy, target hidden — so the wordmark gliding back to centre never
  // crosses a visible control. Reduced motion, a reload mid-page or a hard
  // flick past the bar skip the fold.
  const foldLayerRef = useRef<HTMLDivElement>(null);
  const mobileTargetRef = useRef<HTMLButtonElement>(null);
  const desktopTargetRef = useRef<HTMLDivElement>(null);
  const [foldLanded, setFoldLanded] = useState(false);
  useEffect(() => {
    if (!sticky) return;
    if (!docked) {
      setFoldLanded(false);
      return;
    }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let live = true;
    let frame = 0;
    let tries = 0;
    let fold: ReturnType<typeof playSearchFold> = null;
    const start = () => {
      frame = 0;
      const layer = foldLayerRef.current;
      const target = desktop ? desktopTargetRef.current : mobileTargetRef.current;
      // The desktop pill is lazy and mounts with the dock on a direct jump, so
      // its first frame can still be the Suspense placeholder. Wait a few
      // frames for the real pill (a button) so the fold lands on its size.
      if (desktop && !target?.querySelector("button") && tries < 10) {
        tries += 1;
        frame = window.requestAnimationFrame(start);
        return;
      }
      // Desktop only (2026-12-06): on phones the hero pill simply fades out
      // and the header lupe fades in, as before the fold existed.
      const source = desktop
        ? [...document.querySelectorAll<HTMLElement>("[data-landing-search-fold] button")].find(
            (button) => button.getBoundingClientRect().width > 0,
          )
        : undefined;
      fold = !reduce && layer && target && source ? playSearchFold(layer, source, target, "pill") : null;
      if (!fold) {
        setFoldLanded(true);
        return;
      }
      const landed = fold;
      landed.finished.then(
        () => {
          if (!live) return;
          setFoldLanded(true);
          landed.handOff();
        },
        () => undefined,
      );
    };
    start();
    return () => {
      live = false;
      if (frame) window.cancelAnimationFrame(frame);
      fold?.cancel();
    };
  }, [sticky, docked, desktop]);
  // Target visibility: instant both ways — shown and clickable the moment the
  // bar docks, gone the moment it un-docks.
  const targetStyle = (): CSSProperties => ({
    opacity: docked ? 1 : 0,
    pointerEvents: docked ? "auto" : "none",
  });

  // The frosted surface: desktop ramps with `progress`; mobile is a 0/1 driven
  // by `docked` and eased by the touch-only CSS transition on the element.
  const surfaceOpacity = desktop ? Math.min(1, progress * 3) : docked ? 1 : 0;
  // The frost only shows while the surface is still see-through. Once it is
  // opaque the blur is invisible, yet the browser would keep re-blurring the
  // page under the bar on every scroll frame, so it is dropped there.
  const surfaceBlur = desktop && surfaceOpacity > 0 && surfaceOpacity < 1 ? `blur(${surfaceOpacity * 12}px)` : undefined;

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
      className={`${sticky ? "fixed" : "absolute"} pointer-events-none inset-x-0 top-0 bg-transparent ${menuOpen ? "z-menu" : "z-header"}`}
      // Desktop uses the CSS var (from React `progress`) only for the padding
      // tightening; mobile doesn't need it.
      style={sticky && desktop ? ({ "--header-progress": progress } as CSSProperties) : undefined}
    >
      {/* The hero header hardens into the same opaque material as the results
          header. Desktop ramps its opacity/blur with scroll; on touch it is a
          0/1 that the CSS transition (see index.css `[data-mobile-solid-header]`)
          eases over its own duration when `docked` flips. */}
      {sticky && (
        <div
          aria-hidden
          className="absolute inset-0 bg-surface"
          style={{
            opacity: surfaceOpacity,
            backdropFilter: surfaceBlur,
            WebkitBackdropFilter: surfaceBlur,
          }}
          data-mobile-solid-header
        />
      )}
      {/* Fold layer: holds the short-lived copy of the hero search while it
          folds into the bar. Under the row, so the gliding wordmark (z-10)
          passes over it. */}
      {sticky && <div ref={foldLayerRef} aria-hidden className="pointer-events-none absolute inset-0" />}

      <div
        className={`relative mx-auto px-4 ${innerWidth} ${
          sticky
            ? "py-5 sm:pt-[calc(2rem-var(--header-progress)*0.5rem)] sm:pb-[calc(2rem-var(--header-progress)*1.5rem)]"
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
              <Link
                to="/"
                aria-label={"surfwind data"}
                data-landing-wordmark-glider
                className={`pointer-events-auto absolute inset-y-0 left-0 z-10 flex items-center whitespace-nowrap leading-none before:absolute before:inset-x-0 before:-inset-y-4 before:content-[''] ${heroInk}`}
                style={{
                  transform: docked ? "none" : `translateX(${glideCenterX}px)`,
                  // Deliberately slow + eased so the glide reads as a calm settle
                  // regardless of scroll speed (it is time-based, not scroll-linked).
                  // Off until the first measurement settles (see `glideReady`).
                  transition: glideReady ? "transform 820ms cubic-bezier(0.22, 1, 0.36, 1)" : "none",
                }}
              >
                <Wordmark size={docked ? "dock" : "xl"} animateSize={glideReady} />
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
                  style={sticky ? { opacity: 1 - progress } : undefined}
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

            {/* Desktop: the hero bar folds into this compact pill in the centre
                once docked (see the fold above); the pill itself only shows
                when the fold lands. Only mounted once the hero starts receding
                (`progress > 0`) so it is not a second, hidden "Suchen" control
                sitting in the DOM while the hero is at rest. */}
            {sticky && desktop && progress > 0 && (
              <div
                ref={desktopTargetRef}
                // The pill's label waits for the fold to land, then fades in.
                className={`absolute hidden sm:block [&_[data-fold-label]]:transition-opacity ${
                  foldLanded ? "" : "[&_[data-fold-label]]:opacity-0"
                }`}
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
              readable on the hardened white bar. It fades in on dock; the hero
              pill does not fold into it (the fold is desktop only). */}
          {onMobileSearch && (
            <button
              ref={mobileTargetRef}
              type="button"
              onClick={(event) => onMobileSearch(event.currentTarget)}
              aria-label={t("header.openSearch")}
              // Mobile has no fold (desktop only since 2026-12-06): docking
              // fades the lupe in after a short delay, once the wordmark has
              // begun gliding clear of centre; un-docking hides it at once so
              // the returning wordmark never passes over a visible lupe.
              style={{
                ...targetStyle(),
                transition: docked ? "opacity 260ms ease 140ms" : "opacity 0s",
              }}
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
