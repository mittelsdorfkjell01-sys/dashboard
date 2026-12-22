import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, PersonIcon, UserIcon } from "../lib/icons";
import { useAuth } from "../context/AuthContext";
import { consumeAccountMenuRequest, hasAccountMenuRequest } from "../lib/accountMenuReturn";
import { usePresence } from "../lib/usePresence";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { CONTACT_TOPICS_ANCHOR } from "../lib/infoSections";
import { InMenuPanel, MenuPanelDirty } from "../lib/menuPanel";
import ConfirmDialog from "./ui/ConfirmDialog";
import MobileMenu from "./MobileMenu";
import type { PlainTranslationKey } from "../lib/i18n";

/** The panel grows out of the burger (index.css `.swd-menu-panel`, 560ms) or
 *  the sheet rises (`.swd-menu-sheet`, 520ms); it stays mounted while it
 *  folds back. */
const MENU_CLOSE_MS = 560;

interface NavItem {
  /** Catalogue key, resolved at render — see lib/i18n/locales/de.ts. */
  key: PlainTranslationKey;
  to: string;
  /** Only for a signed-in visitor (the pages behind it need an account). */
  signedIn?: boolean;
}

/** The account pages that open inside the panel (2026-12-10). They are the
 *  same components as the /konto/* routes, loaded on first use. */
const SCREENS = {
  profile: lazy(() => import("../pages/account/Profil")),
  setup: lazy(() => import("../pages/account/Ausruestung")),
  saved: lazy(() => import("../pages/account/Favoriten")),
  settings: lazy(() => import("../pages/account/Einstellungen")),
} satisfies Record<string, ComponentType>;
type Screen = keyof typeof SCREENS;
const isScreen = (value: string): value is Screen => value in SCREENS;

/**
 * The large rows, in the order the user set on 2026-12-10: Profil,
 * Ausrüstung, Gespeicherte Spots, and Einstellungen last. Each opens its page in
 * the panel. Visited spots live in the profile only.
 */
const NAV: (Omit<NavItem, "to"> & { screen: Screen })[] = [
  { key: "accountNav.profile", screen: "profile", signedIn: true },
  { key: "accountNav.setup", screen: "setup", signedIn: true },
  { key: "menu.savedSpots", screen: "saved", signedIn: true },
  // Open to everyone: signed out it shows the units, which live in the browser.
  { key: "accountNav.settings", screen: "settings" },
];

/** The small links above the spot tile; each page offers "Zurück" into the
 *  menu (lib/accountMenuReturn). */
const SMALL: NavItem[] = [
  { key: "siteLinks.contact", to: "/kontakt" },
  { key: "siteLinks.faq", to: "/fragen" },
  { key: "menu.report", to: `/kontakt#${CONTACT_TOPICS_ANCHOR}` },
];

/**
 * The burger menu shared by every public header (redesign 2026-12-10).
 *
 * From 640px it is a panel over the right half of the page that grows out of
 * the burger, and the burger turns into a cross in its own place. On phones it
 * is a sheet that rises from the bottom with tiles and a cross of its own
 * (components/MobileMenu, 2026-12-22). The panel holds:
 *
 *   1. the large rows (Profil, Ausrüstung, Gespeicherte Spots, Einstellungen),
 *   2. at the foot, small: Kontakt · Daten & Fragen · Fehler melden,
 *   3. a photo tile to suggest a spot, nearly to the panel's edges.
 *
 * Dark mode and language moved to the settings page ("Darstellung"); signing
 * out lives there too. Focus moves into the panel and is kept there; Escape,
 * a tap outside or the cross closes it, and focus returns to the burger.
 */
export default function AccountMenu({
  bareOnMobile = false,
  onHero = false,
  onOpenChange,
}: {
  bareOnMobile?: boolean;
  /** The trigger sits on the landing hero photo: keep it brand-dark in both
   *  themes (see `.on-hero-ink`). Never applied to the menu itself, which is a
   *  normal themed surface. */
  onHero?: boolean;
  /** Fires whenever the menu opens or closes, so a header that sits in a lower
   *  stacking layer than the page content can lift itself while it is out. */
  onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  // Coming back from a page on a phone, the menu is simply there again: rising
  // once more would show the page below first (2026-12-22).
  const [open, setOpen] = useState(() => hasAccountMenuRequest() && !window.matchMedia("(min-width: 640px)").matches);
  const [startScreen, setStartScreen] = useState<Screen | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const crossRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  // A page reached from this menu can send the visitor back into it (see
  // lib/accountMenuReturn). The request outlives the history step; the first
  // menu to mount afterwards takes it. Any other navigation — a link inside a
  // page in the panel — closes the menu.
  // Once per history entry: React's development double run of effects would
  // find the request already taken and close the menu it had just opened.
  const seenKey = useRef<string | null>(null);
  useEffect(() => {
    if (seenKey.current === location.key) return;
    seenKey.current = location.key;
    const request = consumeAccountMenuRequest();
    if (request === null) {
      setOpen(false);
      return;
    }
    setStartScreen(isScreen(request) ? request : null);
    setOpen(true);
  }, [location.key]);

  // A page in the panel with unsaved changes (settings) asks before the menu
  // closes or steps back to its rows. `confirm` holds the step to take once
  // the visitor agrees to throw the changes away.
  const dirtyRef = useRef(false);
  const reportDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);
  const [confirm, setConfirm] = useState<(() => void) | null>(null);
  const guarded = useCallback((step: () => void) => {
    if (dirtyRef.current) setConfirm(() => step);
    else step();
  }, []);

  // Stable on purpose: the panel's open effect depends on it.
  const close = useCallback(() => guarded(() => setOpen(false)), [guarded]);
  useEffect(() => {
    if (!open) dirtyRef.current = false;
  }, [open]);
  const panel = usePresence(open, MENU_CLOSE_MS, open);

  // A tap or click anywhere outside the panel and the cross closes the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      // A dialog opened from a page in the panel (delete account, unsaved
      // changes) sits outside it but belongs to it.
      if (target instanceof Element && target.closest('[role="dialog"],[role="alertdialog"]')) return;
      if (panelRef.current?.contains(target) || crossRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, close]);

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            close();
            return;
          }
          setStartScreen(null);
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("menu.trigger")}
        className={`flex h-11 w-11 items-center justify-center p-0 text-ink transition-opacity hover:opacity-60 sm:w-auto sm:gap-2.5 sm:px-2 ${bareOnMobile ? "max-sm:justify-end" : ""} ${onHero ? "on-hero-ink" : ""}`}
      >
        <BurgerGlyph open={open} className="hidden text-lead sm:block" />
        {/* Phones (2026-12-22): the figure in a thin, unfilled ring instead of
            the three lines. The sheet covers it, so it needs no open state. */}
        <span
          data-menu-figure
          aria-hidden="true"
          className="grid h-9 w-9 place-items-center rounded-full border-[1.5px] border-current sm:hidden"
        >
          <PersonIcon width={18} height={18} />
        </span>
        <span className="hidden h-7 w-7 place-items-center sm:grid">
          <UserIcon className="text-body" />
        </span>
      </button>

      {panel.mounted &&
        createPortal(
          <MenuPanel
            shown={panel.shown}
            leaving={!open}
            onClose={close}
            triggerRef={triggerRef}
            panelRef={panelRef}
            crossRef={crossRef}
            startScreen={startScreen}
            guarded={guarded}
            reportDirty={reportDirty}
          />,
          document.body,
        )}
      {/* Inside the menu: the dialog takes the layer above it (ui/Modal). */}
      <InMenuPanel.Provider value={true}>
        <ConfirmDialog
          open={confirm !== null}
          title={t("menu.unsaved.title")}
          message={t("menu.unsaved.message")}
          confirmText={t("menu.unsaved.confirm")}
          variant="danger"
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const step = confirm;
            setConfirm(null);
            dirtyRef.current = false;
            step?.();
          }}
        />
      </InMenuPanel.Provider>
    </div>
  );
}

/** The burger: three lines that fold into a cross while the menu is open
 *  (the outer two turn about the centre, the middle one fades). */
function BurgerGlyph({ open, className }: { open: boolean; className?: string }) {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      aria-hidden="true"
      data-open={open}
      className={`swd-burger ${className ?? ""}`}
    >
      <path d="M4 7h16" data-line="top" />
      <path d="M4 12h16" data-line="mid" />
      <path d="M4 17h16" data-line="bottom" />
    </svg>
  );
}

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink";

interface Anchor {
  /** The burger glyph's box on screen, where the cross sits. */
  top: number;
  left: number;
  width: number;
  height: number;
}

function MenuPanel({
  shown,
  leaving,
  onClose,
  triggerRef,
  panelRef,
  crossRef,
  startScreen,
  guarded,
  reportDirty,
}: {
  shown: boolean;
  /** Closing: the panel is still folding back and must not take taps. */
  leaving: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  panelRef: React.RefObject<HTMLDivElement | null>;
  crossRef: React.RefObject<HTMLButtonElement | null>;
  /** Open straight on this page (coming back after a language change). */
  startScreen: Screen | null;
  /** Runs a step at once, or after the visitor agreed to drop unsaved changes. */
  guarded: (step: () => void) => void;
  reportDirty: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const desktop = useDesktopViewport();
  const [screen, setScreen] = useState<Screen | null>(startScreen);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Read through a ref so the effect below runs once per opening.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [anchor, setAnchor] = useState<Anchor | null>(null);

  // The cross sits exactly where the burger's glyph is, and the panel grows
  // out of its centre.
  useLayoutEffect(() => {
    const place = () => {
      const glyph = triggerRef.current?.querySelector("svg") ?? triggerRef.current;
      if (!glyph) return;
      const r = glyph.getBoundingClientRect();
      setAnchor({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [triggerRef]);

  // The page behind does not scroll while the menu is out.
  useEffect(() => {
    // The page keeps its scrollbar gutter (index.css `scrollbar-gutter:
    // stable`), so nothing shifts sideways.
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    const trigger = triggerRef.current;
    panelRef.current?.querySelector<HTMLElement>("a[href],button:not([disabled])")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // A dialog opened from a page in the panel closes first, on its own.
        const active = document.activeElement;
        if (active && !panelRef.current?.contains(active) && active !== crossRef.current && active.closest('[role="dialog"],[role="alertdialog"]')) return;
        // Handled here: the same key must not reach the "unsaved changes"
        // dialog it may open (ui/Modal listens on window) and close it again.
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      // The cross is part of the loop, so it can close too.
      const inPanel = panelRef.current?.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])',
      );
      if (!inPanel || inPanel.length === 0) return;
      const focusables = crossRef.current ? [crossRef.current, ...inPanel] : [...inPanel];
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Only pull focus back when it was lost with the panel (Escape, a
      // link, the cross) — not from wherever a tap outside put it.
      if (!document.activeElement || document.activeElement === document.body) {
        trigger?.focus();
      }
    };
  }, [triggerRef, panelRef, crossRef]);

  // Switching between the rows and a page: start at the top, and move focus
  // to the first control (the back link on a page, the first row otherwise).
  const firstScreen = useRef(true);
  useEffect(() => {
    if (firstScreen.current) {
      firstScreen.current = false;
      return;
    }
    scrollRef.current?.scrollTo({ top: 0 });
    panelRef.current?.querySelector<HTMLElement>("a[href],button:not([disabled])")?.focus();
  }, [screen, panelRef]);

  const here = location.pathname + location.search;
  const signInHref = `/anmelden?redirect=${encodeURIComponent(here)}`;
  const rows = NAV.filter((item) => !item.signedIn || user);

  // Where the panel's clip starts: the burger's centre, measured from the
  // panel's right and top edges (the panel hugs the right edge of the screen).
  const origin = anchor
    ? {
        ["--menu-ox" as string]: `${Math.max(0, window.innerWidth - (anchor.left + anchor.width / 2))}px`,
        ["--menu-oy" as string]: `${anchor.top + anchor.height / 2}px`,
        // The panel reaches over the scrollbar gutter; its content keeps the
        // same margin on the right as on the left.
        ["--menu-gutter" as string]: `${Math.max(0, window.innerWidth - document.documentElement.clientWidth)}px`,
      }
    : undefined;

  return (
    <>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("menu.trigger")}
        data-shown={shown}
        data-leaving={leaving}
        style={origin}
        // right: over the page's scrollbar gutter too, to the screen's edge.
        className={`fixed inset-y-0 right-[calc(100%-100vw)] z-menu text-ink ${
          desktop ? "swd-menu-panel w-[min(100vw,max(26rem,50vw))] bg-surface" : "swd-menu-sheet left-0 bg-menu-ground"
        }`}
      >
        <div
          ref={scrollRef}
          data-lenis-prevent
          className={`swd-menu-content h-full overflow-y-auto overscroll-contain ${
            desktop
              ? "flex flex-col pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-3 pr-[calc(0.75rem+var(--menu-gutter,0px))] pt-24"
              : "pb-[max(1rem,env(safe-area-inset-bottom))] pl-4 pr-[calc(1rem+var(--menu-gutter,0px))] pt-[max(0.625rem,env(safe-area-inset-top))]"
          }`}
        >
          {!desktop ? (
            <MobileMenu onClose={onClose} closeRef={crossRef} />
          ) : screen ? (
            <MenuPanelDirty.Provider value={reportDirty}>
              <ScreenView screen={screen} anchor={anchor} onBack={() => guarded(() => setScreen(null))} />
            </MenuPanelDirty.Provider>
          ) : (
            <MenuRows user={Boolean(user)} rows={rows} signInHref={signInHref} onClose={onClose} onOpen={setScreen} />
          )}
        </div>
      </div>

      {/* The cross, in the burger's own place and above the panel. */}
      {desktop && anchor && (
        <button
          ref={crossRef}
          type="button"
          onClick={onClose}
          aria-label={t("menu.close")}
          aria-expanded={!leaving}
          style={{
            top: anchor.top + anchor.height / 2 - 22,
            left: anchor.left + anchor.width / 2 - 22,
          }}
          className={`fixed z-menu grid h-11 w-11 place-items-center text-ink transition-opacity hover:opacity-60 ${FOCUS}`}
        >
          <BurgerGlyph open={shown} className="text-lead" />
        </button>
      )}
    </>
  );
}

/** A page in the panel: "‹ Menü" at the top, level with the cross, then the
 *  page itself without its page frame (lib/menuPanel). */
function ScreenView({ screen, anchor, onBack }: { screen: Screen; anchor: Anchor | null; onBack: () => void }) {
  const { t } = useTranslation();
  const Page = SCREENS[screen];
  return (
    <>
      {/* The page scrolls under a quiet band that keeps "Menü" and the cross
          clear (no line, no shadow). */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-10 h-20 bg-surface" />
      <button
        type="button"
        onClick={onBack}
        style={anchor ? { top: anchor.top + anchor.height / 2 - 22 } : undefined}
        className={`absolute left-3 top-4 z-10 flex min-h-11 items-center gap-1 text-caption text-muted transition-colors hover:text-ink ${FOCUS}`}
      >
        <ChevronLeftIcon className="text-body" />
        {t("menu.backToMenu")}
      </button>
      <InMenuPanel.Provider value={true}>
        <Suspense fallback={<p role="status" className="text-caption text-muted">{t("common.loading")}</p>}>
          <Page />
        </Suspense>
      </InMenuPanel.Provider>
    </>
  );
}

/** The menu itself: the large rows, the small links, the spot tile. */
function MenuRows({
  user,
  rows,
  signInHref,
  onClose,
  onOpen,
}: {
  user: boolean;
  rows: typeof NAV;
  signInHref: string;
  onClose: () => void;
  onOpen: (screen: Screen) => void;
}) {
  const { t } = useTranslation();
  const location = useLocation();
  return (
    <>
      <nav aria-label={t("menu.explore")} className="flex flex-col gap-1">
        {!user && (
          <Link to={signInHref} onClick={onClose} className={`flex min-h-11 items-center self-start text-lead font-medium transition-opacity hover:opacity-60 ${FOCUS}`}>
            {t("menu.signIn")}
          </Link>
        )}
        {rows.map(({ key, screen }) => (
          <button
            key={screen}
            type="button"
            onClick={() => onOpen(screen)}
            className={`flex min-h-11 items-center self-start text-lead font-medium transition-opacity hover:opacity-60 ${FOCUS}`}
          >
            {t(key)}
          </button>
        ))}
      </nav>

      <div className="min-h-10 flex-1" />

      <nav aria-label={t("menu.areas")} className="flex flex-wrap gap-x-7">
        {SMALL.map(({ key, to }) => (
          <Link
            key={key}
            to={to}
            state={{ fromMenu: true }}
            onClick={onClose}
            className={`flex min-h-11 items-center text-caption text-muted transition-colors hover:text-ink ${FOCUS}`}
          >
            {t(key)}
          </Link>
        ))}
      </nav>

      {/* Suggesting a spot: a photo tile that runs nearly to the panel's
          edges (2026-12-10). Works without an account. */}
      <Link
        to="/konto/spots"
        onClick={onClose}
        aria-current={location.pathname === "/konto/spots" ? "page" : undefined}
        className={`relative mt-2 block h-[clamp(12rem,32svh,18rem)] shrink-0 overflow-hidden rounded-card text-on-photo ${FOCUS}`}
      >
        <img
          src="/hero-auth-960.webp"
          srcSet="/hero-auth-640.webp 640w, /hero-auth-960.webp 960w, /hero-auth-1280.webp 1280w"
          sizes="(min-width: 640px) 50vw, 100vw"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <span aria-hidden="true" className="swd-menu-tile-shade absolute inset-0" />
        <span className="relative block px-5 pt-4">
          <span className="block text-body font-medium">{t("menu.suggestSpot")}</span>
          <span className="block text-caption opacity-90">{t("menu.suggestSpotHint")}</span>
        </span>
      </Link>
    </>
  );
}
