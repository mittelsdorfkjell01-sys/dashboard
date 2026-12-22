import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { t } from "i18next";
import {
  AccountError, addSubmission, findSimilarSpots, getSubmissionsState, loadMoreSubmissions,
  refreshSubmissions, SUBMISSIONS_EVENT, withdrawSubmission,
  type CollectionState, type MySubmission, type SubmissionStatus,
} from "../../lib/account";
import { Button, Chip, ConfirmDialog, Field, Input, Select } from "../../components/ui";
import UnsavedChangesDialog from "../../components/admin/UnsavedChangesDialog";
import { useAuth } from "../../context/AuthContext";
import { useRegions } from "../../lib/hooks";
import { intlLocale } from "../../lib/i18n/locale";
import { SPORTS, sportLabel } from "../../lib/labels";
import { spotPath } from "../../lib/spotRoutes";
import { useUnsavedChangesGuard } from "../../lib/useUnsavedChangesGuard";
import { AccountPage } from "./AccountLayout";

const SubmissionMapPicker = lazy(() => import("../../components/SubmissionMapPicker"));

/**
 * Spot vorschlagen (2026-12-22): the form is the page, for everyone. Without
 * an account an e-mail address is optional; with one, the visitor's earlier
 * suggestions and their state follow below.
 */
export default function MeineSpots() {
  const { user } = useAuth();
  return (
    <AccountPage title={t("acct.suggestSpot")} intro={t("acct.formLede")}>
      <SuggestForm guest={!user} />
      {user && <MySuggestions />}
    </AccountPage>
  );
}

function SuggestForm({ guest }: { guest: boolean }) {
  const { blocker, setDirty } = useUnsavedChangesGuard();
  const [name, setName] = useState("");
  const [regionId, setRegionId] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [sports, setSports] = useState<string[]>([]);
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [similar, setSimilar] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const sentRef = useRef<HTMLHeadingElement>(null);
  const regions = useRegions();

  useEffect(() => {
    if (name.trim().length < 3) { setSimilar([]); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      findSimilarSpots(name.trim())
        .then((items) => { if (active) setSimilar(items); })
        .catch(() => { if (active) setSimilar([]); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [name]);

  useEffect(() => {
    setDirty("suggest", Boolean(name || regionId || lat || lon || sports.length || email));
  }, [email, lat, lon, name, regionId, setDirty, sports.length]);
  useEffect(() => { if (sent) sentRef.current?.focus(); }, [sent]);

  const region = regions.data?.find((item) => item.id === regionId);
  const center: [number, number] = region?.center ? [region.center.lat, region.center.lon] : [54.4, 10.2];
  const latNumber = Number(lat);
  const lonNumber = Number(lon);
  const validPosition = lat.trim() !== "" && lon.trim() !== "" &&
    Number.isFinite(latNumber) && Number.isFinite(lonNumber) &&
    Math.abs(latNumber) <= 90 && Math.abs(lonNumber) <= 180;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !regionId || !validPosition) return;
    setBusy(true);
    setError(null);
    try {
      await addSubmission({
        name: name.trim(), regionId, lat: latNumber, lon: lonNumber, sports,
        ...(guest ? { email: email.trim() || undefined, website } : {}),
      });
      setSent(name.trim());
      setName(""); setRegionId(""); setLat(""); setLon(""); setSports([]); setEmail("");
    } catch (reason) {
      setError(reason instanceof AccountError ? reason.message : t("acct.submitFailed"));
    } finally {
      setBusy(false);
    }
  };

  if (sent)
    return (
      <div role="status" className="rounded-card bg-tile p-6">
        <h2 ref={sentRef} tabIndex={-1} className="text-body font-medium text-ink outline-none">{t("acct.sentTitle")}</h2>
        <p className="mt-1 max-w-measure text-ui text-muted">{t("acct.sentBody", { name: sent })}</p>
        <Button variant="secondary" className="mt-5" onClick={() => setSent(null)}>{t("acct.another")}</Button>
      </div>
    );

  return (
    <form onSubmit={submit} className="space-y-7">
      <div>
        <Field label={t("acct.spotName")} required>
          <Input value={name} maxLength={200} onChange={(event) => setName(event.target.value)} placeholder={t("acct.namePlaceholder")} required />
        </Field>
        {similar.length > 0 && (
          <div className="mt-3 rounded-card bg-tile p-4 text-ui">
            <p className="text-muted">{t("acct.maybeExists")}</p>
            <ul className="mt-1">
              {similar.map((item) => (
                <li key={item.id}><Link className="inline-flex min-h-11 items-center text-ink underline underline-offset-4" to={spotPath(item)}>{item.name}</Link></li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div>
        <Field label={t("acct.region")} required>
          <Select value={regionId} onChange={(event) => setRegionId(event.target.value)} required>
            <option value="">{t("acct.pickRegion")}</option>
            {(regions.data ?? []).map((item) => (
              <option key={item.id} value={item.id}>{item.name}{item.country ? `, ${item.country}` : ""}</option>
            ))}
          </Select>
        </Field>
        {regions.error && (
          <p role="alert" className="mt-2 text-ui text-danger">{t("acct.regionsFailed")} <button type="button" className="min-h-11 underline" onClick={regions.reload}>{t("acct.retry")}</button></p>
        )}
      </div>
      <div>
        <p className="mb-2 text-ui font-medium text-ink">
          {t("acct.pickPosition")}<span aria-hidden="true" className="ml-0.5 text-danger">*</span>
        </p>
        <div className="overflow-hidden rounded-card">
          <Suspense fallback={<div role="status" className="grid h-56 place-items-center bg-tile text-ui text-muted">{t("acct.mapLoading")}</div>}>
            <SubmissionMapPicker center={center} position={validPosition ? [latNumber, lonNumber] : null} onPick={(a, b) => { setLat(String(a)); setLon(String(b)); }} />
          </Suspense>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field label={t("acct.lat")} required><Input type="number" inputMode="decimal" step="any" min={-90} max={90} value={lat} onChange={(event) => setLat(event.target.value)} required /></Field>
          <Field label={t("acct.lon")} required><Input type="number" inputMode="decimal" step="any" min={-180} max={180} value={lon} onChange={(event) => setLon(event.target.value)} required /></Field>
        </div>
      </div>
      <fieldset>
        <legend className="text-ui font-medium text-ink">{t("acct.sportsOptional")}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {SPORTS.map((sport) => (
            <Chip key={sport} className="min-h-11" active={sports.includes(sport)} onClick={() => setSports((now) => now.includes(sport) ? now.filter((item) => item !== sport) : [...now, sport])}>
              {sportLabel(sport)}
            </Chip>
          ))}
        </div>
      </fieldset>
      {guest && (
        <>
          <Field label={t("acct.emailOptional")} hint={t("acct.emailHint")}>
            <Input type="email" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          {/* Hidden from people; only a bot fills it in (server: check_honeypot). */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
          </div>
        </>
      )}
      {error && <p role="alert" className="text-ui font-medium text-danger">{error}</p>}
      <Button type="submit" loading={busy} disabled={!name.trim() || !regionId || !validPosition}>{t("acct.submit")}</Button>
      <UnsavedChangesDialog blocker={blocker} />
    </form>
  );
}

const STATUS: Record<SubmissionStatus, { label: string; cls: string }> = {
  pending: { get label() { return t("acct.status.pending"); }, cls: "bg-warning-bg text-warning" },
  merged: { get label() { return t("acct.status.merged"); }, cls: "bg-success-bg text-success" },
  rejected: { get label() { return t("acct.status.rejected"); }, cls: "bg-danger-bg text-danger" },
  withdrawn: { get label() { return t("acct.status.withdrawn"); }, cls: "bg-band text-muted" },
};

function MySuggestions() {
  const [state, setState] = useState<CollectionState<MySubmission>>(getSubmissionsState);
  const [withdrawId, setWithdrawId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setState(getSubmissionsState());
    window.addEventListener(SUBMISSIONS_EVENT, refresh);
    void refreshSubmissions();
    return () => window.removeEventListener(SUBMISSIONS_EVENT, refresh);
  }, []);

  const withdraw = async () => {
    if (!withdrawId) return;
    setActionError(null);
    try { await withdrawSubmission(withdrawId); }
    catch (reason) { setActionError(reason instanceof AccountError ? reason.message : t("acct.withdrawFailed")); }
    finally { setWithdrawId(null); }
  };

  return (
    <section className="mt-14">
      <h2 className="text-caption font-medium uppercase tracking-caps text-muted">{t("acct.mine")}</h2>
      {actionError && <p role="alert" className="mt-3 text-ui text-danger">{actionError}</p>}
      {state.status === "loading" && state.items.length === 0 && <p role="status" className="mt-3 text-ui text-muted">{t("acct.loadingSubs")}</p>}
      {state.status === "error" && (
        <div role="alert" className="mt-3 text-ui"><p>{state.error}</p><button type="button" onClick={() => void refreshSubmissions()} className="min-h-11 font-semibold underline">{t("acct.retry")}</button></div>
      )}
      {state.status === "ready" && state.items.length === 0 && <p className="mt-3 text-ui text-muted">{t("acct.noSubs")}</p>}
      <ul className="mt-3 space-y-3">
        {state.items.map((sub) => {
          const status = STATUS[sub.status] ?? { label: t("acct.statusUnknown"), cls: "bg-band text-muted" };
          return (
            <li key={sub.id} className="rounded-card bg-tile p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-ui font-medium text-ink">{sub.name}</h3>
                  <p className="text-caption text-muted">{t("acct.submittedOn", { date: new Date(sub.createdAt).toLocaleDateString(intlLocale()) })}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-caption font-medium ${status.cls}`}>{status.label}</span>
              </div>
              {sub.status === "merged" && !sub.publishedSpotId && <p className="mt-3 text-ui text-muted">{t("acct.mergedNote")}</p>}
              {sub.status === "rejected" && <p className="mt-3 text-ui text-muted">{sub.reviewNote ? t("acct.feedback", { note: sub.reviewNote }) : t("acct.notTaken")}</p>}
              {sub.publishedSpotId && <Link to={spotPath({ id: sub.publishedSpotId, name: sub.name })} className="mt-2 inline-flex min-h-11 items-center text-ui text-ink underline underline-offset-4">{t("acct.viewSpot")}</Link>}
              {sub.status === "pending" && <button type="button" onClick={() => setWithdrawId(sub.id)} className="mt-2 min-h-11 text-ui text-ink underline underline-offset-4">{t("acct.withdraw")}</button>}
            </li>
          );
        })}
      </ul>
      {state.hasMore && <Button variant="secondary" className="mt-4" loading={state.status === "loading"} onClick={() => void loadMoreSubmissions()}>{t("acct.loadMore")}</Button>}
      <ConfirmDialog open={withdrawId !== null} title={t("acct.withdrawTitle")} message={t("acct.withdrawMessage")} confirmText={t("acct.withdrawConfirm")} onCancel={() => setWithdrawId(null)} onConfirm={() => void withdraw()} />
    </section>
  );
}
