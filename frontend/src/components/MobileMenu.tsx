import { useEffect, useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { FAVORITES_EVENT, getFavoritesState, refreshFavorites } from "../lib/account";
import {
  BookmarkIcon,
  ChevronRightIcon,
  CloseIcon,
  FilterIcon,
  MapIcon,
  MoonIcon,
  PersonLineIcon,
  PlusIcon,
  SunIcon,
  WingLineIcon,
} from "../lib/icons";
import { initialsOf } from "../lib/initials";
import { sportLabel } from "../lib/labels";
import { SITE_LINKS } from "../lib/siteLinks";
import { useSiteTheme } from "../lib/theme";
import { switchThemeWithWave } from "../lib/themeWave";
import { Wordmark } from "./ui";
import { SwitchTrack } from "./ui/Switch";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";
const TILE = "rounded-card bg-menu-tile";
const PRESS = "transition-opacity hover:opacity-80 active:opacity-70";

/**
 * The burger menu on phones (2026-12-22): tiles on a sheet over the whole
 * screen. It is navigation only — every tile opens a page of its own, which
 * leads back into this menu (`fromMenu`, see lib/accountMenuReturn). From
 * 640px the panel in AccountMenu stays as it was.
 *
 *   1. who is here: a greeting, or the way to sign in,
 *   2. the pages: Profil and Ausrüstung with an account, Gespeichert,
 *      Einstellungen; the trip planner announced, not tappable,
 *   3. at the foot: dark mode, suggesting a spot, then the small links to
 *      help, contact and the legal pages — on phones this is the one place
 *      they stand (user's choice, 2026-12-22).
 */
export default function MobileMenu({
  onClose,
  closeRef,
}: {
  onClose: () => void;
  closeRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const signInHref = `/anmelden?redirect=${encodeURIComponent(location.pathname + location.search)}`;
  const savedCount = useSavedCount();
  const sports = (user?.preferences.sports ?? []).map(sportLabel).join(" · ");
  const savedHint = savedCount === null || (!user && savedCount === 0)
    ? t("menu.tiles.savedHint")
    : t("menu.tiles.savedCount", { count: savedCount });

  return (
    <div className="flex min-h-full flex-col gap-3 [@media(max-height:720px)]:gap-2">
      <div className="mb-2 flex h-11 [@media(max-height:720px)]:mb-0 shrink-0 items-center justify-between">
        <Wordmark size="sm" />
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t("menu.close")}
          className="back-glyph -mr-1"
        >
          <CloseIcon />
        </button>
      </div>

      {user ? (
        <div className={`flex shrink-0 items-center gap-3.5 p-5 [@media(max-height:720px)]:py-3.5 ${TILE}`}>
          <Avatar>{initialsOf(user.displayName, user.email)}</Avatar>
          <div className="min-w-0">
            <p className="truncate text-title font-medium">{t("menu.tiles.hello", { name: user.displayName })}</p>
            {sports && <p className="truncate text-caption text-muted">{sports}</p>}
          </div>
        </div>
      ) : (
        <div className={`flex shrink-0 flex-col gap-4 p-5 ${TILE}`}>
          <div className="flex items-center gap-3.5">
            <Avatar><PersonLineIcon width={24} height={24} /></Avatar>
            <div className="min-w-0">
              <p className="text-title font-medium">{t("menu.welcome")}</p>
              <p className="text-caption text-muted">{t("menu.tiles.guestHint")}</p>
            </div>
          </div>
          <Link
            to={signInHref}
            onClick={onClose}
            className={`flex min-h-11 items-center justify-center rounded-full border border-menu-outline text-ui font-medium transition-colors hover:bg-line ${FOCUS}`}
          >
            {t("menu.signIn")}
          </Link>
        </div>
      )}

      <nav aria-label={t("menu.areas")} className="grid shrink-0 grid-cols-2 gap-3 [@media(max-height:720px)]:gap-2">
        {user && (
          <>
            <Tile to="/konto/profil" icon={PersonLineIcon} label={t("accountNav.profile")} hint={t("menu.tiles.profileHint")} onClose={onClose} />
            <Tile to="/konto/setup" icon={WingLineIcon} label={t("menu.tiles.gear")} hint={t("menu.tiles.gearHint")} onClose={onClose} />
          </>
        )}
        <Tile to="/konto/favoriten" icon={BookmarkIcon} label={t("menu.tiles.saved")} hint={savedHint} onClose={onClose} />
        <Tile to="/konto/einstellungen" icon={FilterIcon} label={t("accountNav.settings")} hint={t("menu.tiles.settingsHint")} onClose={onClose} />
        {/* Announced only: no link, no button, a tap does nothing. */}
        <p className={`col-span-2 flex h-16 [@media(max-height:720px)]:h-14 items-center gap-3.5 px-[1.125rem] text-muted ${TILE}`}>
          <MapIcon className="shrink-0" width={22} height={22} />
          <span className="flex-1 text-ui font-medium">{t("menu.tiles.planner")}</span>
          <span className="text-caption uppercase tracking-caps">{t("menu.tiles.soon")}</span>
        </p>
      </nav>

      <div className="mt-auto flex shrink-0 flex-col gap-3 [@media(max-height:720px)]:gap-2">
        <DarkModeRow />
        <Link
          to="/konto/spots"
          state={{ fromMenu: true }}
          onClick={onClose}
          className={`flex min-h-16 items-center gap-3.5 px-[1.125rem] py-3 [@media(max-height:720px)]:min-h-14 [@media(max-height:720px)]:py-2 ${TILE} ${PRESS} ${FOCUS}`}
        >
          <PlusIcon className="shrink-0 text-accent" width={22} height={22} />
          <span className="min-w-0 flex-1">
            <span className="block text-ui font-medium">{t("menu.suggestSpot")}</span>
            <span className="block text-caption text-muted">{t("menu.tiles.suggestHint")}</span>
          </span>
          <ChevronRightIcon className="shrink-0 text-muted" width={16} height={16} />
        </Link>
        <nav aria-label={t("menu.siteLinks")} className="-mb-2 -mt-1 flex flex-wrap justify-center gap-x-4">
          {SITE_LINKS.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              state={{ fromMenu: true }}
              onClick={onClose}
              className={`inline-flex min-h-11 items-center text-caption text-muted ${PRESS} ${FOCUS}`}
            >
              {t(link.key)}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}

function Avatar({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="grid h-[3.25rem] w-[3.25rem] shrink-0 place-items-center rounded-full bg-menu-avatar text-body font-medium">
      {children}
    </span>
  );
}

function Tile({
  to,
  icon: Icon,
  label,
  hint,
  onClose,
}: {
  to: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  label: string;
  hint: string;
  onClose: () => void;
}) {
  return (
    <Link
      to={to}
      state={{ fromMenu: true }}
      onClick={onClose}
      // Everything here is a little lower on short screens (max-height
      // 720px), so the menu fits without scrolling.
      className={`flex min-h-[clamp(5.75rem,13.5svh,7rem)] flex-col justify-between gap-2 px-[1.125rem] py-4 [@media(max-height:720px)]:py-3 ${TILE} ${PRESS} ${FOCUS}`}
    >
      <Icon className="text-accent" width={22} height={22} />
      <span>
        <span className="block text-ui font-medium">{label}</span>
        <span className="block text-caption text-muted">{hint}</span>
      </span>
    </Link>
  );
}

function DarkModeRow() {
  const { t } = useTranslation();
  const theme = useSiteTheme();
  // Own state, set in the same step as the theme: the picture the wave
  // uncovers already shows the switch in its new position.
  const [dark, setDark] = useState(theme === "dark");
  useEffect(() => setDark(theme === "dark"), [theme]);
  const Icon = dark ? MoonIcon : SunIcon;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      onClick={() => switchThemeWithWave(dark ? "light" : "dark", () => flushSync(() => setDark(!dark)))}
      className={`flex min-h-[3.75rem] [@media(max-height:720px)]:min-h-[3.25rem] items-center gap-3.5 px-[1.125rem] text-left ${TILE} ${FOCUS}`}
    >
      <Icon className="shrink-0 text-accent" width={22} height={22} />
      <span className="flex-1 text-ui font-medium">{t("menu.tiles.darkMode")}</span>
      <SwitchTrack
        checked={dark}
        icons={{ off: <SunIcon width={10} height={10} />, on: <MoonIcon width={10} height={10} /> }}
      />
    </button>
  );
}

/** How many spots are saved (account or browser); null until that is known. */
function useSavedCount(): number | null {
  const read = () => {
    const state = getFavoritesState();
    return state.status === "ready" ? state.items.length : null;
  };
  const [count, setCount] = useState<number | null>(read);
  useEffect(() => {
    const update = () => setCount(read());
    window.addEventListener(FAVORITES_EVENT, update);
    if (getFavoritesState().status === "idle") void refreshFavorites();
    else update();
    return () => window.removeEventListener(FAVORITES_EVENT, update);
  }, []);
  return count;
}
