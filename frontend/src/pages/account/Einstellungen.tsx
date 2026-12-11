import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { usePrefs } from "../../context/PrefsContext";
import {
  updateProfile,
  requestEmailChange,
  updatePreferences,
  changePassword,
  deleteAccount,
  downloadAccountExport,
  AccountError,
} from "../../lib/account";
import {
  WIND_UNIT_LABELS,
  WAVE_UNIT_LABELS,
  TEMP_UNIT_LABELS,
  DISTANCE_UNIT_LABELS,
  type WindUnit,
} from "../../lib/units";
import { Button, Field, Input } from "../../components/ui";
import Segmented from "../../components/ui/Segmented";
import { ChevronRightIcon } from "../../lib/icons";
import { useInMenuPanel } from "../../lib/menuPanel";
import Modal from "../../components/ui/Modal";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import SportConditionsSection from "./SportConditionsSection";
import { AccountPage } from "./AccountLayout";
import UnsavedChangesDialog from "../../components/admin/UnsavedChangesDialog";
import {
  useFormDirty,
  useUnsavedChangesGuard,
} from "../../lib/useUnsavedChangesGuard";
import Switch from "../../components/ui/Switch";
import ThemeToggle from "../../components/ThemeToggle";
import LanguageSwitcher from "../../components/LanguageSwitcher";
import { useTranslation } from "react-i18next";

/**
 * Account settings (redesign 2026-12-10): short groups with a small caps
 * label, no hairlines and no boxes, a lot of room. Order: units, my
 * conditions, display, account, data, notifications (only where mail is set
 * up), sign out. Nothing "planned" is shown — only what works.
 */
export default function Einstellungen() {
  const { t } = useTranslation();
  const { blocker, markDirty, markClean, setDirty } = useUnsavedChangesGuard();
  const setProfileDirty = useCallback(
    (value: boolean) => (value ? markDirty("profile") : markClean("profile")),
    [markClean, markDirty]
  );
  const setPasswordDirty = useCallback(
    (value: boolean) => (value ? markDirty("password") : markClean("password")),
    [markClean, markDirty]
  );
  const setEmailDirty = useCallback(
    (value: boolean) => (value ? markDirty("email") : markClean("email")),
    [markClean, markDirty]
  );
  const setConditionsDirty = useCallback(
    (value: boolean) => (value ? markDirty("conditions") : markClean("conditions")),
    [markClean, markDirty]
  );
  const { user } = useAuth();
  if (!user) return <GuestSettings />;
  return (
    <AccountPage title={t("settings.pageTitle")}>
      <div className="space-y-12">
        <UnitsSection />
        <SportConditionsSection onDirtyChange={setConditionsDirty} />
        <DisplaySection />
        <AccountSection onProfileDirty={setProfileDirty} onEmailDirty={setEmailDirty} onPasswordDirty={setPasswordDirty} />
        <PrivacySection onDirtyChange={(dirty) => setDirty("delete-account", dirty)} />
        {user.mailAvailable && <NotificationsSection />}
        <SignOutSection />
      </div>
      <UnsavedChangesDialog blocker={blocker} />
    </AccountPage>
  );
}

/** Signed out: the units (stored in this browser), the display, and a way to
 *  sign in for the rest. */
function GuestSettings() {
  const { t } = useTranslation();
  const location = useLocation();
  const signIn = `/anmelden?redirect=${encodeURIComponent(location.pathname)}`;
  return (
    <AccountPage title={t("settings.pageTitle")}>
      <div className="space-y-12">
        <UnitsSection />
        <DisplaySection />
        <Section title={t("settings.guest.title")} description={t("settings.guest.description")}>
          <Link to={signIn} className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 text-ui font-medium text-surface">
            {t("menu.signIn")}
          </Link>
        </Section>
      </div>
    </AccountPage>
  );
}

// --- section chassis -------------------------------------------------------

/** A group: a small caps label, an optional short note, then its rows. */
function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h2 className="text-caption font-medium uppercase tracking-caps text-muted">{title}</h2>
      {description && <p className="mt-1 max-w-measure text-caption text-muted">{description}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** One line: a label on the left, its control or value on the right. */
function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 text-ui text-ink">
      <span className="min-w-0">{label}</span>
      {children}
    </div>
  );
}

/** A row that opens its form below it (name, e-mail, password). */
function DisclosureRow({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center justify-between gap-4 text-left text-ui text-ink transition-opacity hover:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <span>{label}</span>
        <span className="flex min-w-0 items-center gap-1 text-muted">
          <span className="truncate">{value}</span>
          <ChevronRightIcon className={`shrink-0 text-body transition-transform duration-base ${open ? "rotate-90" : ""}`} />
        </span>
      </button>
      {open && <div className="pb-6 pt-2">{children}</div>}
    </div>
  );
}

function Note({ kind, children }: { kind: "ok" | "err"; children: ReactNode }) {
  return (
    <p
      role={kind === "err" ? "alert" : "status"}
      className={`text-ui font-medium ${kind === "ok" ? "text-success" : "text-danger"}`}
    >
      {children}
    </p>
  );
}

// --- Units: wind on its own, the rest metric or imperial (2026-12-10) -------

const WIND_SHORT: Record<WindUnit, string> = { kn: "kn", bft: "Bft", ms: "m/s" };
const METRIC = { wave: "m", temp: "c", distance: "km" } as const;
const IMPERIAL = { wave: "ft", temp: "f", distance: "mi" } as const;
type Measure = "metric" | "imperial" | "mixed";

function UnitsSection() {
  const { t } = useTranslation();
  const { units, setUnit, updateUnits, retrySave, saving, error } = usePrefs();
  const measure: Measure =
    units.wave === METRIC.wave && units.temp === METRIC.temp && units.distance === METRIC.distance
      ? "metric"
      : units.wave === IMPERIAL.wave && units.temp === IMPERIAL.temp && units.distance === IMPERIAL.distance
        ? "imperial"
        : "mixed";
  return (
    <Section title={t("settings.units.title")}>
      <Row label={t("settings.units.wind")}>
        <Segmented<WindUnit>
          size="sm"
          label={t("settings.units.wind")}
          value={units.wind}
          onChange={(v) => setUnit("wind", v)}
          options={(Object.keys(WIND_SHORT) as WindUnit[]).map((id) => ({ id, label: WIND_SHORT[id], title: WIND_UNIT_LABELS[id] }))}
        />
      </Row>
      <Row label={t("settings.units.measures")}>
        <Segmented<Measure>
          size="sm"
          label={t("settings.units.measures")}
          value={measure}
          onChange={(v) => updateUnits(v === "imperial" ? IMPERIAL : METRIC)}
          options={[
            { id: "metric", label: t("settings.units.metric"), title: `${WAVE_UNIT_LABELS.m} · ${TEMP_UNIT_LABELS.c} · ${DISTANCE_UNIT_LABELS.km}` },
            { id: "imperial", label: t("settings.units.imperial"), title: `${WAVE_UNIT_LABELS.ft} · ${TEMP_UNIT_LABELS.f} · ${DISTANCE_UNIT_LABELS.mi}` },
          ]}
        />
      </Row>
      {saving && <p role="status" className="mt-2 text-caption text-muted">{t("settings.units.saving")}</p>}
      {error && <div role="alert" className="mt-2 text-caption text-danger">{error} <button type="button" onClick={retrySave} disabled={saving} className="min-h-11 font-semibold underline">{t("common.retry")}</button></div>}
    </Section>
  );
}

// --- Display: dark mode and language (moved here from the burger menu,
// 2026-12-10) ------------------------------------------------------------------

function DisplaySection() {
  const { t } = useTranslation();
  // In the menu's panel the page remounts with a new language; the panel
  // then opens here again.
  const inPanel = useInMenuPanel();
  return (
    <Section title={t("settings.display.title")}>
      <div className="-mx-3">
        <ThemeToggle variant="menu" />
        <LanguageSwitcher variant="sheet" reopenMenuAt={inPanel ? "settings" : undefined} />
      </div>
    </Section>
  );
}

// --- Account: name, e-mail and password as rows that open their form -------

function AccountSection({
  onProfileDirty,
  onEmailDirty,
  onPasswordDirty,
}: {
  onProfileDirty: (dirty: boolean) => void;
  onEmailDirty: (dirty: boolean) => void;
  onPasswordDirty: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  return (
    <Section title={t("settings.account.title")}>
      <DisclosureRow label={t("settings.profile.name")} value={user?.displayName ?? ""}>
        <ProfileForm onDirtyChange={onProfileDirty} />
      </DisclosureRow>
      <DisclosureRow label={t("settings.rows.email")} value={user?.email ?? ""}>
        <EmailForm onDirtyChange={onEmailDirty} />
      </DisclosureRow>
      <DisclosureRow label={t("settings.rows.password")} value={t("settings.rows.change")}>
        <PasswordForm onDirtyChange={onPasswordDirty} />
      </DisclosureRow>
    </Section>
  );
}

function ProfileForm({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.displayName ?? "");
  const [note, setNote] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    onDirtyChange(name !== (user?.displayName ?? ""));
  }, [name, onDirtyChange, user?.displayName]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNote(null);
    setBusy(true);
    try {
      const updated = await updateProfile({ displayName: name });
      setUser(updated);
      setNote({ kind: "ok", msg: t("settings.profile.saved") });
    } catch (err) {
      setNote({ kind: "err", msg: err instanceof AccountError ? err.message : t("settings.profile.failed") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label={t("settings.profile.name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? t("settings.profile.submitting") : t("settings.profile.submit")}
        </Button>
        {note && <Note kind={note.kind}>{note.msg}</Note>}
      </div>
    </form>
  );
}

function EmailForm({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const { user, setUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  useEffect(() => onDirtyChange(Boolean(email || password)), [email, password, onDirtyChange]);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setNote(null);
    try {
      setUser(await requestEmailChange(email, password));
      setEmail(""); setPassword("");
      setNote({ kind: "ok", msg: t("settings.email.sent") });
    } catch (err) {
      setNote({ kind: "err", msg: err instanceof AccountError ? err.message : t("settings.email.failed") });
    } finally { setBusy(false); }
  };
  return <form onSubmit={submit} className="space-y-4">
    <p className="text-caption text-muted">
      {t("settings.email.current", { email: user?.email ?? "" })}
      {user?.pendingEmail ? t("settings.email.pending", { email: user.pendingEmail }) : ""}
    </p>
    <Field label={t("settings.email.newLabel")}><Input type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
    <Field label={t("settings.email.currentPassword")}><Input type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
    <div className="flex flex-wrap items-center gap-3"><Button type="submit" variant="secondary" disabled={busy || !email || !password}>{busy ? t("settings.email.submitting") : t("settings.email.submit")}</Button>{note && <Note kind={note.kind}>{note.msg}</Note>}</div>
  </form>;
}

function PasswordForm({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [note, setNote] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    onDirtyChange(Boolean(oldPw || newPw));
  }, [newPw, oldPw, onDirtyChange]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNote(null);
    setBusy(true);
    try {
      await changePassword(oldPw, newPw);
      setOldPw("");
      setNewPw("");
      setNote({ kind: "ok", msg: t("settings.password.changed") });
    } catch (err) {
      setNote({ kind: "err", msg: err instanceof AccountError ? err.message : t("settings.password.failed") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label={t("settings.password.current")}>
        <Input type="password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} autoComplete="current-password" />
      </Field>
      <Field label={t("settings.password.new")} hint={t("settings.password.hint")}>
        <Input type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="secondary" disabled={busy || !oldPw || !newPw}>
          {busy ? t("settings.password.submitting") : t("settings.password.submit")}
        </Button>
        {note && <Note kind={note.kind}>{note.msg}</Note>}
      </div>
    </form>
  );
}

// --- 4) Privacy & content (planned visibility + functional data) -----------

function PrivacySection({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discardOpen, setDiscardOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState("");
  const dirty = useFormDirty(password, "", open);

  const exportData = async () => {
    setExportBusy(true); setExportError("");
    try { await downloadAccountExport(); }
    catch (err) { setExportError(err instanceof AccountError ? err.message : t("settings.privacy.exportFailed")); }
    finally { setExportBusy(false); }
  };

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const close = () => {
    if (busy) return;
    if (dirty) setDiscardOpen(true);
    else setOpen(false);
  };

  const remove = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await deleteAccount(password);
      setUser(null);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof AccountError ? err.message : t("settings.privacy.deleteFailed"));
      setBusy(false);
    }
  };

  return (
    <Section title={t("settings.privacy.dataHeading")}>
      <button type="button" disabled={exportBusy} onClick={() => void exportData()} className={ROW_BUTTON}>
        <span>{exportBusy ? t("settings.privacy.exporting") : t("settings.privacy.exportSubmit")}</span>
        <DownloadGlyph />
      </button>
      <button type="button" onClick={() => setOpen(true)} className={ROW_BUTTON}>
        <span>{t("settings.privacy.deleteSubmit")}</span>
        <ChevronRightIcon className="text-body text-muted" />
      </button>
      {exportError && <p role="alert" className="mt-2 text-ui text-danger">{exportError}</p>}

      <Modal open={open} onClose={close} labelledBy="delete-account-title" describedBy="delete-account-description">
        <form onSubmit={remove} className="space-y-4">
          <div>
            <h2 id="delete-account-title" className="text-lead font-semibold text-ink">
              {t("settings.privacy.deleteTitle")}
            </h2>
            <p id="delete-account-description" className="mt-2 text-ui text-muted">
              {t("settings.privacy.deleteBody")}
            </p>
          </div>
          <Field label={t("settings.privacy.deletePassword")}>
            <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
          </Field>
          {error && <p role="alert" className="text-ui text-danger">{error}</p>}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={close} disabled={busy}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="danger" disabled={busy || !password}>
              {busy ? t("settings.privacy.deleting") : t("settings.privacy.deleteConfirm")}
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={discardOpen}
        title={t("settings.privacy.discardTitle")}
        message={t("settings.privacy.discardMessage")}
        confirmText={t("settings.privacy.discardConfirm")}
        variant="danger"
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          setPassword("");
          setOpen(false);
        }}
      />
    </Section>
  );
}

// --- 5) Notifications (planned) --------------------------------------------

function NotificationsSection() {
  const { t } = useTranslation();
  const { user, setUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const enabled = user?.preferences.submissionEmails ?? false;
  const toggle = async () => {
    setBusy(true); setError("");
    try { setUser(await updatePreferences({ submissionEmails: !enabled })); }
    catch (err) { setError(err instanceof AccountError ? err.message : t("settings.notifications.saveFailed")); }
    finally { setBusy(false); }
  };
  return (
    <Section title={t("settings.notifications.title")}>
      <Switch checked={enabled} disabled={busy} onChange={() => void toggle()}>{t("settings.notifications.submissionEmails")}</Switch>
      {error && <p role="alert" className="mt-2 text-ui text-danger">{error}</p>}
    </Section>
  );
}

// --- 6) Sign out -------------------------------------------------------------

/** Signing out lives here since 2026-11-27: the burger menu lost its
 *  "Abmelden" row when it was redesigned. */
function SignOutSection() {
  const { t } = useTranslation();
  const { logout } = useAuth();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={async () => { await logout(); navigate("/"); }}
      className="min-h-11 text-caption text-muted transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      {t("menu.signOut")}
    </button>
  );
}

const ROW_BUTTON =
  "flex min-h-11 w-full items-center justify-between gap-4 text-left text-ui text-ink transition-opacity hover:opacity-70 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

function DownloadGlyph() {
  return (
    <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-body text-muted">
      <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
    </svg>
  );
}
