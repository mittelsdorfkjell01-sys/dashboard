import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, Chip, Input } from "../../components/ui";
import UnsavedChangesDialog from "../../components/admin/UnsavedChangesDialog";
import { useAuth } from "../../context/AuthContext";
import {
  AccountError, FAVORITES_EVENT, getFavoritesState, getRiderProfile, getRiderSportProfile,
  getSubmissionsState, getVisitsState, putRiderProfile, putRiderSportProfile, refreshFavorites,
  refreshSubmissions, refreshVisits, SUBMISSIONS_EVENT, updatePreferences, updateProfile, VISITS_EVENT,
  type CollectionState, type FavoriteSpot, type MySubmission, type RiderLevel, type RiderProfile,
  type RiderSportProfile, type SportKey, type VisitedSpot,
} from "../../lib/account";
import { intlLocale } from "../../lib/i18n/locale";
import { initialsOf } from "../../lib/initials";
import { LEVELS, levelLabel, SPORTS, sportLabel, styleLabel, WATER_CHARACTERS, waterCharacterLabel } from "../../lib/labels";
import { useInMenuPanel } from "../../lib/menuPanel";
import { spotPath } from "../../lib/spotRoutes";
import { useUnsavedChangesGuard } from "../../lib/useUnsavedChangesGuard";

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

/** The riding styles that make sense for a sport; surfing has just the one. */
const SPORT_STYLES: Record<SportKey, readonly string[]> = {
  kitesurf: ["freeride", "freestyle", "big_air", "wavekite"],
  windsurf: ["freeride", "freestyle", "wave_riding"],
  wing: ["freeride", "freestyle", "wave_riding"],
  surf: [],
};
/** The scoring reads weights from 0 to 3; "I like this" is the full weight. */
const LIKED = 3;

/**
 * Profil (2026-12-22), the page about the person: name, sports, per sport the
 * level and what one likes, weight, and the spots visited. The name is edited
 * only here. Choices save on their own; name and weight have a button.
 */
export default function Profil() {
  const { user } = useAuth();
  const inPanel = useInMenuPanel();
  const { blocker, setDirty } = useUnsavedChangesGuard();
  const setNameDirty = useCallback((dirty: boolean) => setDirty("name", dirty), [setDirty]);
  const setWeightDirty = useCallback((dirty: boolean) => setDirty("weight", dirty), [setDirty]);
  if (!user) return null;
  return (
    <div className={inPanel ? "" : "mx-auto max-w-content px-5 pb-[max(3rem,env(safe-area-inset-bottom))] pt-16"}>
      <Head onDirtyChange={setNameDirty} />
      <Counts />
      <SportsSection onWeightDirty={setWeightDirty} />
      <VisitedSection />
      <UnsavedChangesDialog blocker={blocker} />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="text-caption font-medium uppercase tracking-caps text-muted">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

const messageOf = (reason: unknown, fallback: string) =>
  reason instanceof AccountError ? reason.message : fallback;

function Head({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const { user, setUser } = useAuth();
  const saved = user?.displayName ?? "";
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => onDirtyChange(editing && name !== saved), [editing, name, onDirtyChange, saved]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setUser(await updateProfile({ displayName: name.trim() }));
      setEditing(false);
    } catch (reason) {
      setError(messageOf(reason, t("profile.saveFailed")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-3.5 pr-12">
        <span aria-hidden="true" className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-ink text-body font-medium text-surface">
          {initialsOf(saved, user?.email ?? "")}
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-title font-medium text-ink">{saved || t("accountNav.profile")}</h1>
          {!editing && (
            <button type="button" onClick={() => { setName(saved); setEditing(true); }} className="min-h-11 text-caption text-muted underline underline-offset-4 hover:text-ink">
              {t("profile.editName")}
            </button>
          )}
        </div>
      </div>
      {editing && (
        <form onSubmit={submit} className="mt-4 max-w-md">
          <Input value={name} maxLength={120} autoFocus autoComplete="nickname" aria-label={t("profile.name")} onChange={(event) => setName(event.target.value)} />
          {error && <p role="alert" className="mt-2 text-ui text-danger">{error}</p>}
          <div className="mt-3 flex gap-2">
            <Button type="submit" loading={busy} disabled={!name.trim()}>{t("common.save")}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setEditing(false)}>{t("common.cancel")}</Button>
          </div>
        </form>
      )}
    </>
  );
}

function SportsSection({ onWeightDirty }: { onWeightDirty: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const { user, setUser } = useAuth();
  const [sports, setSports] = useState<string[]>(user?.preferences.sports ?? []);
  const [error, setError] = useState<string | null>(null);

  const toggle = async (sport: string) => {
    const before = sports;
    // Always in the house order, whatever was tapped first.
    const next = SPORTS.filter((key) => (key === sport ? !before.includes(key) : before.includes(key)));
    setSports(next);
    setError(null);
    try {
      setUser(await updatePreferences({ sports: next }));
    } catch (reason) {
      setSports(before);
      setError(messageOf(reason, t("profile.saveFailed")));
    }
  };

  return (
    <Section title={t("profile.sports")}>
      <div className="flex flex-wrap gap-2">
        {SPORTS.map((sport) => (
          <Chip key={sport} className="min-h-11" active={sports.includes(sport)} onClick={() => void toggle(sport)}>{sportLabel(sport)}</Chip>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-ui text-danger">{error}</p>}
      {sports.length > 0 && (
        <div className="mt-4 grid gap-3">
          {sports.map((sport) => (
            <SportCard key={sport} sport={sport as SportKey}>
              {sport === "kitesurf" && <WeightField onDirtyChange={onWeightDirty} />}
            </SportCard>
          ))}
        </div>
      )}
    </Section>
  );
}

/** Level first; what one likes appears once the level is known, because the
 *  server stores both as one record that needs a level. */
function SportCard({ sport, children }: { sport: SportKey; children?: ReactNode }) {
  const { t } = useTranslation();
  const [data, setData] = useState<RiderSportProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The record is written whole: one after the other, so the last tap wins.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef<RiderSportProfile | null>(null);

  const load = useCallback(() => {
    setError(null);
    return getRiderSportProfile(sport)
      .then((profile) => { latest.current = profile; setData(profile); })
      .catch((reason) => setError(messageOf(reason, t("profile.loadFailed"))));
  }, [sport, t]);
  useEffect(() => { void load(); }, [load]);

  const save = (patch: Partial<RiderSportProfile>) => {
    if (!latest.current) return;
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setData(next);
    setError(null);
    queue.current = queue.current.then(async () => {
      try {
        await putRiderSportProfile(sport, {
          level: next.level, styleWeights: next.styleWeights, preferredWaterCharacter: next.preferredWaterCharacter,
        });
      } catch (reason) {
        const message = messageOf(reason, t("profile.saveFailed"));
        await load();
        setError(message);
      }
    });
  };

  const styles = data
    ? [...SPORT_STYLES[sport], ...Object.keys(data.styleWeights).filter((key) => data.styleWeights[key] > 0 && !SPORT_STYLES[sport].includes(key))]
    : [];

  return (
    <div role="group" aria-label={sportLabel(sport)} className="rounded-card bg-tile p-5">
      <h3 className="text-ui font-medium text-ink">{sportLabel(sport)}</h3>
      {error && <p role="alert" className="mt-2 text-ui text-danger">{error}</p>}
      {!data && error && <button type="button" onClick={() => void load()} className="min-h-11 text-ui underline">{t("common.retry")}</button>}
      {data && (
        <>
          <Choices label={t("profile.level")}>
            {LEVELS.map((level) => (
              <Chip key={level} className="min-h-11" active={data.level === level} onClick={() => save({ level: level as RiderLevel })}>{level === "competition" ? t("profile.competition") : levelLabel(level)}</Chip>
            ))}
          </Choices>
          {data.level && styles.length > 0 && (
            <Choices label={t("profile.style")}>
              {styles.map((style) => {
                const liked = (data.styleWeights[style] ?? 0) > 0;
                return (
                  <Chip key={style} className="min-h-11" active={liked} onClick={() => save({ styleWeights: { ...data.styleWeights, [style]: liked ? 0 : LIKED } })}>{styleLabel(style)}</Chip>
                );
              })}
            </Choices>
          )}
          {data.level && (
            <Choices label={t("profile.water")}>
              {WATER_CHARACTERS.map((water) => {
                const liked = data.preferredWaterCharacter.includes(water);
                return (
                  <Chip
                    key={water}
                    className="min-h-11"
                    active={liked}
                    onClick={() => save({
                      preferredWaterCharacter: liked
                        ? data.preferredWaterCharacter.filter((key) => key !== water)
                        : [...data.preferredWaterCharacter, water],
                    })}
                  >
                    {waterCharacterLabel(water)}
                  </Chip>
                );
              })}
            </Choices>
          )}
        </>
      )}
      {children}
    </div>
  );
}

function Choices({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="mt-4">
      <p className="text-caption text-muted">{label}</p>
      <div className="mt-2 flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** Only kitesurfing uses the weight (kite size and wind), so only its card
 *  asks for it, and says why (2026-12-22). */
function WeightField({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const [profile, setProfile] = useState<RiderProfile | null>(null);
  const [weight, setWeight] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const saved = profile?.weightKg == null ? "" : String(profile.weightKg);
  const dirty = profile !== null && weight !== saved;
  useEffect(() => {
    onDirtyChange(dirty);
    // Deselecting the sport takes the field away, and its unsaved text with it.
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    let active = true;
    getRiderProfile()
      .then((loaded) => {
        if (!active) return;
        setProfile(loaded);
        setWeight(loaded.weightKg == null ? "" : String(loaded.weightKg));
      })
      .catch((reason) => active && setNote({ ok: false, text: messageOf(reason, t("profile.loadFailed")) }));
    return () => { active = false; };
  }, [t]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!profile) return;
    setBusy(true);
    setNote(null);
    try {
      // Saved as a whole: everything this page does not show goes back unchanged.
      const { profileVersion: _version, ...rest } = profile;
      const next = await putRiderProfile({ ...rest, weightKg: weight === "" ? null : Number(weight) });
      setProfile(next);
      setWeight(next.weightKg == null ? "" : String(next.weightKg));
      setNote({ ok: true, text: t("profile.saved") });
    } catch (reason) {
      setNote({ ok: false, text: messageOf(reason, t("profile.saveFailed")) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4">
      <p className="text-caption text-muted">{t("profile.weight")}</p>
      <form onSubmit={submit} className="mt-2 flex flex-wrap items-center gap-3">
        <div className="relative w-32">
          <Input
            type="number" min="30" max="160" step="0.5" inputMode="decimal" aria-label={t("profile.weightLabel")} aria-describedby="weight-why"
            value={weight} disabled={!profile || busy} className="pr-10"
            onChange={(event) => { setWeight(event.target.value); setNote(null); }}
          />
          <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ui text-muted">{"kg"}</span>
        </div>
        {dirty && <Button type="submit" loading={busy}>{t("common.save")}</Button>}
        {note && <p role={note.ok ? "status" : "alert"} className={`text-ui ${note.ok ? "text-success" : "text-danger"}`}>{note.text}</p>}
      </form>
      <p id="weight-why" className="mt-2 max-w-[42ch] text-caption text-muted">{t("profile.weightWhy")}</p>
    </div>
  );
}

function Counts() {
  const { t } = useTranslation();
  const [favorites, setFavorites] = useState<CollectionState<FavoriteSpot>>(getFavoritesState);
  const [submissions, setSubmissions] = useState<CollectionState<MySubmission>>(getSubmissionsState);
  const visits = useVisits();
  useEffect(() => {
    const syncFavorites = () => setFavorites(getFavoritesState());
    const syncSubmissions = () => setSubmissions(getSubmissionsState());
    window.addEventListener(FAVORITES_EVENT, syncFavorites);
    window.addEventListener(SUBMISSIONS_EVENT, syncSubmissions);
    void refreshFavorites();
    void refreshSubmissions();
    return () => {
      window.removeEventListener(FAVORITES_EVENT, syncFavorites);
      window.removeEventListener(SUBMISSIONS_EVENT, syncSubmissions);
    };
  }, []);
  return (
    <div className="mt-8 flex gap-10">
      <Stat to="/konto/favoriten" count={favorites.items.length} label={t("auth.profile.saved")} />
      <Stat to="/konto/besucht" count={visits.length} label={t("auth.profile.visited")} />
      <Stat to="/konto/spots" count={submissions.items.length} label={t("auth.profile.added")} />
    </div>
  );
}

function useVisits(): VisitedSpot[] {
  const [visits, setVisits] = useState(() => getVisitsState().items);
  useEffect(() => {
    const sync = () => setVisits(getVisitsState().items);
    window.addEventListener(VISITS_EVENT, sync);
    return () => window.removeEventListener(VISITS_EVENT, sync);
  }, []);
  return visits;
}

function VisitedSection() {
  const { t } = useTranslation();
  const visits = useVisits();
  useEffect(() => { void refreshVisits(); }, []);
  return (
    <Section title={t("menu.visited")}>
      {visits.length > 0 ? (
        <ul className="flex flex-col">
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
        <p className="max-w-[46ch] text-caption text-muted">{t("auth.profile.visitedEmpty")}</p>
      )}
      <Link
        to={visits.length > 0 ? "/konto/besucht" : "/search"}
        className="mt-2 inline-flex min-h-11 items-center text-caption text-muted transition-colors hover:text-ink"
      >
        {visits.length > 0 ? t("auth.profile.seeMore") : t("auth.profile.discover")}
      </Link>
    </Section>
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
