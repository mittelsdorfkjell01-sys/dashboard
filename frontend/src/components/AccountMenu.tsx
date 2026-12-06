import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type SVGProps } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { UserIcon } from "../lib/icons";
import { useAuth } from "../context/AuthContext";
import { initialsOf } from "../lib/initials";
import { sportLabel } from "../lib/labels";
import ThemeToggle from "./ThemeToggle";
import LanguageSwitcher from "./LanguageSwitcher";
import { consumeAccountMenuRequest } from "../lib/accountMenuReturn";
import { usePresence } from "../lib/usePresence";
import type { PlainTranslationKey } from "../lib/i18n";

/** The menu fades and settles in over 150ms and out over 120ms (index.css `.swd-menu-pop`). */
const MENU_CLOSE_MS = 120;

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

interface NavItem {
  /** Catalogue key, resolved at render — see lib/i18n/locales/de.ts. */
  key: PlainTranslationKey;
  to: string;
  icon: Icon;
  /** Only for a signed-in visitor (the pages behind it need an account). */
  signedIn?: boolean;
  /** The page offers "Zurück" into the menu (lib/accountMenuReturn). */
  fromMenu?: boolean;
}

/**
 * The menu's rows, in the order the user set on 2026-11-27: Mein Setup,
 * Favoriten, Besuchte Spots, Einstellungen (for everyone — signed out the
 * units), Reiseplaner, Daten & Fragen, Kontakt. Suggesting a spot is not a
 * row but its own tile above the switches.
 * The wind map and the start page are not rows any more; the legal pages
 * stay in the footer.
 */
const NAV: NavItem[] = [
  { key: "accountNav.setup", to: "/konto/setup", icon: SetupGlyph, signedIn: true },
  { key: "menu.favorites", to: "/konto/favoriten", icon: FavoritesGlyph, signedIn: true },
  { key: "menu.visited", to: "/konto/besucht", icon: VisitedGlyph, signedIn: true },
  // Open to everyone: signed out it shows the units, which live in the browser.
  { key: "accountNav.settings", to: "/konto/einstellungen", icon: SettingsGlyph },
  { key: "accountNav.trips", to: "/konto/reisen", icon: TripsGlyph, signedIn: true },
  { key: "siteLinks.faq", to: "/fragen", icon: FaqGlyph, fromMenu: true },
  { key: "siteLinks.contact", to: "/kontakt", icon: ContactGlyph, fromMenu: true },
];

/**
 * The burger menu shared by every public header. Since 2026-12-06 it is a
 * panel that opens right at the burger again (as before the full-page drawer
 * of 2026-11-27), only a little larger than the old dropdown; the burger
 * itself turns into a cross while it is open and closes it.
 *
 *   1. a photo head with, at its lower edge: who you are — initials, name and
 *      sports — leading to the profile; signed out a welcome and sign-in,
 *   2. the rows, each with a fine grey line symbol ("1 · Fein", 1.5 line,
 *      2026-11-27); the page you are on is tinted,
 *   3. a dashed tile to suggest a spot, like an empty place to fill,
 *   4. at the foot: the two display switches (dark mode, language).
 *
 * Signing out lives on the settings page. Focus moves into the panel and is
 * kept there; Escape, a tap outside or the cross closes it, and focus
 * returns to the burger.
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
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  // A page reached from this menu can send the visitor back into it (see
  // lib/accountMenuReturn). The request outlives the history step; the first
  // menu to mount afterwards takes it.
  useEffect(() => {
    if (consumeAccountMenuRequest()) setOpen(true);
  }, [location.key]);

  // Stable on purpose: the panel's open effect depends on it.
  const close = useCallback(() => setOpen(false), []);
  const panel = usePresence(open, MENU_CLOSE_MS);

  const rootRef = useRef<HTMLDivElement>(null);

  // A tap or click anywhere outside the burger and its panel closes the menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t(open ? "menu.close" : "menu.trigger")}
        className={`flex h-11 w-11 items-center justify-center p-0 text-ink transition-opacity hover:opacity-60 sm:w-auto sm:gap-2.5 sm:px-2 ${bareOnMobile ? "max-sm:justify-end" : ""} ${onHero ? "on-hero-ink" : ""}`}
      >
        <BurgerGlyph open={open} className="text-lead" />
        <span className="hidden h-7 w-7 place-items-center sm:grid">
          <UserIcon className="text-body" />
        </span>
      </button>

      {panel.mounted && <MenuPanel shown={panel.shown} leaving={!open} onClose={close} returnFocusRef={triggerRef} />}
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
      strokeWidth={1.8}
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

const ROW_FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink";

function MenuPanel({
  shown,
  leaving,
  onClose,
  returnFocusRef,
}: {
  shown: boolean;
  /** Closing: the panel is still fading out and must not take taps. */
  leaving: boolean;
  onClose: () => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const panelRef = useRef<HTMLDivElement>(null);
  // Read through a ref so the effect below runs once per opening.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const trigger = returnFocusRef.current;
    panelRef.current?.querySelector<HTMLElement>("a[href],button:not([disabled])")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      // The burger (now the cross) is part of the loop, so it can close too.
      const inPanel = panelRef.current?.querySelectorAll<HTMLElement>(
        'a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])',
      );
      if (!inPanel || inPanel.length === 0) return;
      const focusables = trigger ? [trigger, ...inPanel] : [...inPanel];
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
      // link) — not from wherever a tap outside put it.
      if (!document.activeElement || document.activeElement === document.body) {
        trigger?.focus();
      }
    };
  }, [returnFocusRef]);

  // Hang the panel from the burger's right edge, but keep 12px clear of both
  // screen edges: on phones the burger sits further in than the panel is
  // narrow, and the panel would otherwise run off the left side.
  useLayoutEffect(() => {
    const place = () => {
      const panel = panelRef.current;
      const anchor = panel?.offsetParent;
      if (!panel || !anchor) return;
      const right = anchor.getBoundingClientRect().right;
      const margin = 12;
      const shift = Math.max(0, margin - (right - panel.offsetWidth));
      panel.style.right = `${-shift}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);

  const here = location.pathname + location.search;
  const signInHref = `/anmelden?redirect=${encodeURIComponent(here)}`;
  const rows = NAV.filter((item) => !item.signedIn || user);
  const sports = user?.preferences?.sports ?? [];

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={t("menu.trigger")}
      data-shown={shown}
      data-leaving={leaving}
      className="swd-menu-pop absolute right-0 top-[calc(100%+0.5rem)] z-menu flex max-h-[calc(100svh-5rem)] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-y-auto overscroll-contain rounded-card bg-surface shadow-float ring-1 ring-line"
    >
        {/* Photo head: who you are, or a welcome with sign-in, at the lower
            edge of the photo. The photo is the house wave (the sign-in
            page's), darkened toward its foot so the white type reads without
            any shadow on the letters. */}
        <div className="relative flex min-h-32 shrink-0 flex-col justify-end overflow-hidden px-5 pb-4 pt-10">
          <img src="/hero-auth-640.webp" alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
          <span aria-hidden="true" className="swd-drawer-photo-shade absolute inset-0" />
          {user ? (
            <Link to="/konto/profil" onClick={onClose} className={`relative flex items-center gap-3 self-start text-on-photo ${ROW_FOCUS}`}>
              <span className="grid h-12 w-12 shrink-0 on-hero-ink place-items-center rounded-full bg-on-photo text-body font-semibold text-ink">
                {initialsOf(user.displayName, user.email)}
              </span>
              <span>
                <span className="block text-lead font-semibold leading-tight">{user.displayName || t("menu.myProfile")}</span>
                {sports.length > 0 && <span className="block text-caption opacity-90">{sports.map(sportLabel).join(" · ")}</span>}
              </span>
            </Link>
          ) : (
            <div className="relative flex flex-col items-start gap-3 text-on-photo">
              <span>
                <span className="block text-lead font-semibold leading-tight">{t("menu.welcome")}</span>
                <span className="block text-caption opacity-90">{t("menu.welcomeHint")}</span>
              </span>
              <Link
                to={signInHref}
                onClick={onClose}
                className={`flex min-h-11 items-center gap-2 on-hero-ink rounded-full bg-on-photo px-4 text-ui font-semibold text-ink ${ROW_FOCUS}`}
              >
                <UserIcon className="text-body" />
                {t("menu.signIn")}
              </Link>
            </div>
          )}
        </div>

        <nav aria-label={t("menu.explore")} className="flex flex-col px-3 pt-3">
          {rows.map(({ key, to, icon: Icon, fromMenu }) => {
            const current = location.pathname === to;
            return (
              <Link
                key={to}
                to={to}
                state={fromMenu ? { fromMenu: true } : undefined}
                onClick={onClose}
                aria-current={current ? "page" : undefined}
                className={`swd-menu-row flex min-h-11 items-center gap-3 rounded-card px-3 text-ui text-ink-soft transition-colors hover:bg-band ${ROW_FOCUS}`}
              >
                <Icon className="shrink-0 text-lead text-muted" />
                <span className="flex-1">{t(key)}</span>
              </Link>
            );
          })}
        </nav>

        {/* Suggesting a spot: a dashed tile of its own above the switches,
            like an empty place waiting to be filled ("4 · Foto läuft aus",
            2026-11-27). Signed out it leads through sign-in. */}
        <div className="mt-auto px-3 pt-6">
          <Link
            to="/konto/spots"
            onClick={onClose}
            aria-current={location.pathname === "/konto/spots" ? "page" : undefined}
            className={`swd-spot-tile flex items-center gap-4 rounded-card p-4 text-ink transition-colors hover:bg-band ${ROW_FOCUS}`}
          >
            <span className="swd-spot-tile-mark grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted">
              <SuggestSpotGlyph className="text-lead" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-ui font-semibold">{t("menu.suggestSpot")}</span>
              <span className="block text-caption text-muted">{t("menu.suggestSpotHint")}</span>
            </span>
          </Link>
        </div>

        {/* The foot: the two display switches as before. */}
        <div className="px-3 pb-3 pt-4">
          <div className="border-t border-line px-3 pt-2">
            <ThemeToggle variant="menu" />
            <LanguageSwitcher variant="menu" />
          </div>
        </div>
    </div>
  );
}

/* ── The menu's symbols, "1 · Fein" (user pick 2026-11-27) ─────────────────
 * One family drawn for this menu: an even 1.5 line in the muted grey, round
 * caps and joins, on the 24 grid. The words lead; the symbols only go along. */

function Glyph({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      {children}
    </svg>
  );
}

/** Mein Setup: a board. */
function SetupGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <path d="M12 2.5c3.1 3 4.4 7 4.4 10.3 0 4.6-2.1 8.2-4.4 8.7-2.3-.5-4.4-4.1-4.4-8.7C7.6 9.5 8.9 5.5 12 2.5Z" />
      <path d="M12 7v10" />
    </Glyph>
  );
}

/** Favoriten: a heart. */
function FavoritesGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <path d="M12 20.2s-7.6-4.6-7.6-10.4A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.6 2.5c0 5.8-7.6 10.4-7.6 10.4Z" />
    </Glyph>
  );
}

/** Besuchte Spots: a pin with a tick. */
function VisitedGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <path d="M12 21.2s-6.8-5.8-6.8-11.4a6.8 6.8 0 0 1 13.6 0c0 5.6-6.8 11.4-6.8 11.4Z" />
      <path d="m9.2 9.9 1.9 1.9 3.7-3.7" />
    </Glyph>
  );
}

/** Einstellungen: a cog. */
function SettingsGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <path d="M10.3 2.8h3.4l.5 2.4 1.6.9 2.3-.8 1.7 2.9-1.8 1.6v1.9l1.8 1.6-1.7 2.9-2.3-.8-1.6.9-.5 2.4h-3.4l-.5-2.4-1.6-.9-2.3.8-1.7-2.9 1.8-1.6v-1.9L4.2 8.2l1.7-2.9 2.3.8 1.6-.9.5-2.4Z" />
      <circle cx="12" cy="12" r="2.6" />
    </Glyph>
  );
}

/** Reiseplaner: a calendar. */
function TripsGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <path d="M5.2 5.2h13.6a1.7 1.7 0 0 1 1.7 1.7v11.9a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7V6.9a1.7 1.7 0 0 1 1.7-1.7Z" />
      <path d="M3.5 10h17M8 14h2M14 14h2M8 17h2M8 3v3.4M16 3v3.4" />
    </Glyph>
  );
}

/** Daten & Fragen: a question mark in a circle. */
function FaqGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6" />
      <circle cx="12" cy="16.9" r="1.1" fill="currentColor" stroke="none" />
    </Glyph>
  );
}

/** Kontakt: an envelope. */
function ContactGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <path d="M5 5.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z" />
      <path d="m4 7.5 8 5.6 8-5.6" />
    </Glyph>
  );
}

/** Spot vorschlagen: a pin with a plus. */
function SuggestSpotGlyph(props: SVGProps<SVGSVGElement>) {
  return (
    <Glyph {...props}>
      <path d="M12 21.2s-6.8-5.8-6.8-11.4a6.8 6.8 0 0 1 13.6 0c0 5.6-6.8 11.4-6.8 11.4Z" />
      <path d="M12 6.8v6M9 9.8h6" />
    </Glyph>
  );
}
