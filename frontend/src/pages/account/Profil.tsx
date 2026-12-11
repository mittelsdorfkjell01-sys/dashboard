import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import {
  getFavoritesState,
  getSubmissionsState,
  refreshFavorites,
  refreshSubmissions,
  refreshVisits,
  FAVORITES_EVENT,
  SUBMISSIONS_EVENT,
  VISITS_EVENT,
  getVisitsState,
  type FavoriteSpot,
  type MySubmission,
  type CollectionState,
  type VisitedSpot,
} from "../../lib/account";
import { initialsOf } from "../../lib/initials";
import { sportLabel } from "../../lib/labels";
import { spotPath } from "../../lib/spotRoutes";
import { intlLocale } from "../../lib/i18n/locale";
import { useInMenuPanel } from "../../lib/menuPanel";

const MONTH_YEAR = new Map<string, Intl.DateTimeFormat>();
function monthYear(iso: string): string {
  const locale = intlLocale();
  let format = MONTH_YEAR.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { month: "short", year: "numeric" });
    MONTH_YEAR.set(locale, format);
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : format.format(date);
}

/**
 * Profile (redesign 2026-12-10): the initials, name and sports; three small
 * counts (saved, visited, suggested); the spots you have visited — they live
 * here only, no longer in the menu — and a way to the trip planner. Small
 * headings, no lines, no boxes. In the menu's panel it drops its page frame.
 */
export default function Profil() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const inPanel = useInMenuPanel();
  const [favState, setFavState] = useState<CollectionState<FavoriteSpot>>(getFavoritesState);
  const [subState, setSubState] = useState<CollectionState<MySubmission>>(getSubmissionsState);
  const [visitState, setVisitState] = useState<CollectionState<VisitedSpot>>(getVisitsState);

  useEffect(() => {
    const refreshFavs = () => setFavState(getFavoritesState());
    const refreshSubs = () => setSubState(getSubmissionsState());
    const syncVisits = () => setVisitState(getVisitsState());
    window.addEventListener(FAVORITES_EVENT, refreshFavs);
    window.addEventListener(SUBMISSIONS_EVENT, refreshSubs);
    window.addEventListener(VISITS_EVENT, syncVisits);
    void refreshFavorites();
    void refreshSubmissions();
    void refreshVisits();
    return () => {
      window.removeEventListener(FAVORITES_EVENT, refreshFavs);
      window.removeEventListener(SUBMISSIONS_EVENT, refreshSubs);
      window.removeEventListener(VISITS_EVENT, syncVisits);
    };
  }, []);

  if (!user) return null;

  const sports = user.preferences?.sports ?? [];
  const visits = visitState.items;

  return (
    <div className={inPanel ? "" : "mx-auto max-w-content px-5 pb-[max(3rem,env(safe-area-inset-bottom))] pt-16"}>
      {/* Who you are */}
      <div className="flex items-center gap-3.5">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-ink text-ui font-semibold text-surface">
          {initialsOf(user.displayName, user.email)}
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-lead font-medium text-ink">{user.displayName || t("auth.profile.welcome")}</h1>
          {sports.length > 0 ? (
            <p className="text-caption text-muted">{sports.map(sportLabel).join(" · ")}</p>
          ) : (
            <Link to="/konto/einstellungen" className="text-caption text-muted underline underline-offset-4 hover:text-ink">
              {t("auth.profile.pickSports")}
            </Link>
          )}
        </div>
      </div>

      {/* Counts */}
      <div className="mt-9 flex gap-10">
        <Stat to="/konto/favoriten" count={favState.items.length} label={t("auth.profile.saved")} />
        <Stat to="/konto/besucht" count={visits.length} label={t("auth.profile.visited")} />
        <Stat to="/konto/spots" count={subState.items.length} label={t("auth.profile.added")} />
      </div>

      {/* Visited spots: only here since 2026-12-10 */}
      <section className="mt-12">
        <h2 className="text-caption font-medium uppercase tracking-caps text-muted">{t("menu.visited")}</h2>
        {visits.length > 0 ? (
          <ul className="mt-3 flex flex-col">
            {visits.slice(0, 5).map((visit) => (
              <li key={visit.id}>
                <Link
                  to={spotPath({ id: visit.spotId, name: visit.name })}
                  className="flex min-h-11 items-center justify-between gap-4 text-ui text-ink transition-opacity hover:opacity-70"
                >
                  <span className="min-w-0 truncate">{visit.name}</span>
                  <span className="shrink-0 text-caption text-muted">{monthYear(visit.visitedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 max-w-[46ch] text-caption text-muted">{t("auth.profile.visitedEmpty")}</p>
        )}
        <Link
          to={visits.length > 0 ? "/konto/besucht" : "/search"}
          className="mt-2 inline-flex min-h-11 items-center text-caption text-muted transition-colors hover:text-ink"
        >
          {visits.length > 0 ? t("auth.profile.seeMore") : t("auth.profile.discover")}
        </Link>
      </section>

      {/* Trips */}
      <section className="mt-10">
        <Link to="/konto/reisen" className="inline-flex min-h-11 items-center text-ui text-ink transition-opacity hover:opacity-70">
          {t("accountNav.trips")}
        </Link>
      </section>
    </div>
  );
}

function Stat({ to, count, label }: { to: string; count: number; label: string }) {
  return (
    <Link
      to={to}
      aria-label={`${count} ${label}`}
      className="block text-ink transition-opacity hover:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      <span className="block text-lead font-medium tabular-nums">{count}</span>
      <span className="block text-caption text-muted">{label}</span>
    </Link>
  );
}
