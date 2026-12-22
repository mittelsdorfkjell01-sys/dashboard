import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../context/AuthContext";
import { ChevronLeftIcon, CloseIcon } from "../../lib/icons";
import Footer from "../../components/Footer";
import { useInMenuPanel } from "../../lib/menuPanel";
import { requestAccountMenu } from "../../lib/accountMenuReturn";

/** What works without an account: units and display, saved spots (both kept in
 *  the browser) and suggesting a spot. */
const GUEST_PAGES = new Set(["/konto/einstellungen", "/konto/favoriten", "/konto/spots"]);

const historyIndex = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;

/** A page with steps of its own (adding gear) hands the arrow its step back. */
const StepBack = createContext<{ current: (() => void) | null } | null>(null);

/** While mounted, the arrow at the top runs `step`. False inside the desktop
 *  menu's panel, which has no such arrow: show a back link there. */
export function useStepBack(step: () => void): boolean {
  const slot = useContext(StepBack);
  useEffect(() => {
    if (!slot) return;
    slot.current = step;
    return () => {
      if (slot.current === step) slot.current = null;
    };
  }, [slot, step]);
  return slot !== null;
}

/**
 * Full-screen shell for the signed-in account area. Every sub-page is its own
 * full-bleed screen opened from the account menu, including Ausrüstung; the arrow at the
 * top left goes one step back (into the menu, to the previous page or step),
 * the cross at the top right leaves the area for the page underneath
 * (2026-12-22; before, a lone cross did the arrow's job). Redirects to /anmelden when signed out, except on
 * the GUEST_PAGES.
 *
 * The old brand bar + tab rail were dropped: the account areas are now reached
 * from the burger menu (see AccountMenu / Figma Frame 76/77), not a tab shell.
 */
export default function AccountLayout() {
  const { t } = useTranslation();
  const { user, ready, sessionError, refreshSession } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const stepBack = useRef<(() => void) | null>(null);
  // Where in the history this area was entered; the cross leaves to before it.
  const [entered] = useState(historyIndex);

  if (!ready)
    return <main role="status" className="mx-auto max-w-lg px-4 py-20 text-center text-ui text-muted">{t("account.loading")}</main>;
  if (sessionError)
    return (
      <main className="mx-auto max-w-lg px-4 py-20 text-center">
        <h1 className="text-title font-semibold text-ink">{t("account.unavailableTitle")}</h1>
        <p role="alert" className="mt-3 text-ui text-muted">{sessionError}</p>
        <button type="button" onClick={() => void refreshSession()} className="mt-6 min-h-11 rounded-card bg-ink px-5 text-ui font-semibold text-surface">{t("common.retry")}</button>
      </main>
    );
  if (!user && !GUEST_PAGES.has(location.pathname)) {
    const redirect = encodeURIComponent(location.pathname + location.search + location.hash);
    return <Navigate to={`/anmelden?redirect=${redirect}`} replace />;
  }

  // The menu is a transient overlay, so step back through history; a page
  // opened directly falls back to the landing page. Reached from the menu, the
  // step back opens that menu again.
  const fromMenu = Boolean((location.state as { fromMenu?: boolean } | null)?.fromMenu);
  const goBack = () => {
    if (stepBack.current) {
      stepBack.current();
      return;
    }
    if (fromMenu) requestAccountMenu();
    if (historyIndex() > 0) navigate(-1);
    else navigate("/");
  };
  const leave = () => {
    const now = historyIndex();
    const before = Math.min(entered, now) - 1;
    if (before >= 0) navigate(before - now);
    else navigate("/");
  };

  return (
    <div className="relative min-h-screen bg-page">
      <button
        type="button"
        onClick={goBack}
        aria-label={t("common.back")}
        // The disc like every back and close control (2026-11-29).
        className="back-glyph fixed left-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 sm:left-4"
      >
        <ChevronLeftIcon width={24} height={24} />
      </button>
      <button
        type="button"
        onClick={leave}
        aria-label={t("common.close")}
        className="back-glyph fixed right-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 sm:right-4"
      >
        <CloseIcon width={24} height={24} />
      </button>
      <StepBack.Provider value={stepBack}>
        <Outlet />
      </StepBack.Provider>
      {/* The info and legal pages are linked from the footer only; the
          account area keeps it so the Impressum is one tap away here too. */}
      <Footer />
    </div>
  );
}

/**
 * Shared padded container + title for the plain account sub-pages (Saved,
 * Spots besucht, Spot vorschlagen, Ausrüstung, Einstellungen). Profil brings its own
 * full-bleed hero instead of this header.
 */
export function AccountPage({
  title,
  intro,
  action,
  children,
}: {
  title: string;
  intro?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const inPanel = useInMenuPanel();
  // Small headings and plenty of room (2026-12-10): the title is no larger
  // than a lede, the copy stays at UI size.
  const header = (
    <header className="mb-8 flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-lead font-medium text-ink">{title}</h1>
        {intro && <p className="mt-1 text-caption text-muted">{intro}</p>}
      </div>
      {action}
    </header>
  );
  if (inPanel)
    return (
      <div>
        {header}
        {children}
      </div>
    );
  return (
    <div className="mx-auto max-w-content px-5 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-16">
      {header}
      {children}
    </div>
  );
}
