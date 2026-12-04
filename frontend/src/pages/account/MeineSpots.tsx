import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  addSubmission, findSimilarSpots, getSubmissionsState, loadMoreSubmissions, refreshSubmissions,
  SUBMISSIONS_EVENT, withdrawSubmission, AccountError,
  type CollectionState, type MySubmission, type SubmissionStatus,
} from "../../lib/account";
import { useRegions } from "../../lib/hooks";
import { SPORTS, sportLabel } from "../../lib/labels";
import { spotPath } from "../../lib/spotRoutes";
import { Button, Field, Input, Select } from "../../components/ui";
import Modal from "../../components/ui/Modal";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { PlusCircleIcon } from "../../lib/icons";
import { AccountPage } from "./AccountLayout";
import { t } from "i18next";
import { intlLocale } from "../../lib/i18n/locale";

const SubmissionMapPicker = lazy(() => import("../../components/SubmissionMapPicker"));
const STATUS: Record<SubmissionStatus, { label: string; cls: string }> = {
  pending: { get label() { return t("acct.status.pending"); }, cls: "bg-warning-bg text-warning" },
  merged: { get label() { return t("acct.status.merged"); }, cls: "bg-success-bg text-success" },
  rejected: { get label() { return t("acct.status.rejected"); }, cls: "bg-danger-bg text-danger" },
  withdrawn: { get label() { return t("acct.status.withdrawn"); }, cls: "bg-band text-muted" },
};

export default function MeineSpots() {
  const [state, setState] = useState<CollectionState<MySubmission>>(getSubmissionsState);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [regionId, setRegionId] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [sports, setSports] = useState<string[]>([]);
  const [similar, setSimilar] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [withdrawId, setWithdrawId] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const regions = useRegions(open);

  useEffect(() => {
    const refresh = () => setState(getSubmissionsState());
    window.addEventListener(SUBMISSIONS_EVENT, refresh);
    void refreshSubmissions();
    return () => window.removeEventListener(SUBMISSIONS_EVENT, refresh);
  }, []);

  useEffect(() => {
    if (!open || name.trim().length < 3) { setSimilar([]); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      void findSimilarSpots(name.trim()).then((items) => { if (active) setSimilar(items); }).catch(() => { if (active) setSimilar([]); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [name, open]);

  const region = regions.data?.find((item) => item.id === regionId);
  const center: [number, number] = region?.center
    ? [region.center.lat, region.center.lon] : [54.4, 10.2];
  const latNumber = Number(lat);
  const lonNumber = Number(lon);
  const validPosition = lat.trim() !== "" && lon.trim() !== "" &&
    Number.isFinite(latNumber) && Number.isFinite(lonNumber) &&
    latNumber >= -90 && latNumber <= 90 && lonNumber >= -180 && lonNumber <= 180;
  const dirty = Boolean(name || regionId || lat || lon || sports.length);

  const resetForm = () => { setName(""); setRegionId(""); setLat(""); setLon(""); setSports([]); setError(null); setSimilar([]); };
  const closeForm = () => {
    if (busy) return;
    if (dirty) { setConfirmDiscard(true); return; }
    setOpen(false);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !regionId || !validPosition) return;
    setBusy(true); setError(null);
    try {
      await addSubmission({ name: name.trim(), regionId, lat: latNumber, lon: lonNumber, sports });
      resetForm(); setOpen(false);
    } catch (err) {
      setError(err instanceof AccountError ? err.message : t("acct.submitFailed"));
    } finally { setBusy(false); }
  };

  const withdraw = async () => {
    if (!withdrawId) return;
    setActionError(null);
    try { await withdrawSubmission(withdrawId); setWithdrawId(null); }
    catch (err) { setActionError(err instanceof AccountError ? err.message : t("acct.withdrawFailed")); setWithdrawId(null); }
  };

  return (
    <AccountPage title={t("acct.addSpots")}>
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-measure text-ui text-muted">{t("acct.lede")}</p>
        <Button onClick={() => setOpen(true)}><PlusCircleIcon className="text-lead" /> {t("acct.suggestSpot")}</Button>
      </div>

      <Modal open={open} onClose={closeForm} labelledBy="suggest-spot-title" cardClassName="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-card bg-surface p-5 sm:p-6">
        <form onSubmit={submit} className="space-y-4">
          <h2 id="suggest-spot-title" className="text-lead font-semibold text-ink">{t("acct.suggestSpot")}</h2>
          <p className="text-ui text-muted">{t("acct.formLede")}</p>
          <Field label={t("acct.spotName")} required><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={t("acct.namePlaceholder")} required /></Field>
          {similar.length > 0 && <div className="rounded-card bg-band p-3 text-ui"><p className="font-semibold text-ink">{t("acct.maybeExists")}</p><ul className="mt-1 space-y-1">{similar.map((item) => <li key={item.id}><Link className="text-ink underline" to={spotPath(item)}>{item.name}</Link></li>)}</ul></div>}
          <Field label={t("acct.region")} required>
            <Select value={regionId} onChange={(e) => setRegionId(e.target.value)} required>
              <option value="">{t("acct.pickRegion")}</option>
              {(regions.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}{item.country ? `, ${item.country}` : ""}</option>)}
            </Select>
          </Field>
          {regions.error && <p role="alert" className="text-ui text-danger">{t("acct.regionsFailed")} <button type="button" className="underline" onClick={regions.reload}>{t("acct.retry")}</button></p>}
          <div>
            <p className="mb-2 text-ui font-medium text-ink">{t("acct.pickPosition")}</p>
            <Suspense fallback={<div role="status" className="grid h-56 place-items-center bg-band text-ui text-muted">{t("acct.mapLoading")}</div>}>
              <SubmissionMapPicker center={center} position={validPosition ? [latNumber, lonNumber] : null} onPick={(a, b) => { setLat(String(a)); setLon(String(b)); }} />
            </Suspense>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Field label={t("acct.lat")} required><Input type="number" inputMode="decimal" step="any" min={-90} max={90} value={lat} onChange={(e) => setLat(e.target.value)} required /></Field>
              <Field label={t("acct.lon")} required><Input type="number" inputMode="decimal" step="any" min={-180} max={180} value={lon} onChange={(e) => setLon(e.target.value)} required /></Field>
            </div>
          </div>
          <fieldset>
            <legend className="text-ui font-medium text-ink">{t("acct.sportsOptional")}</legend>
            <div className="mt-2 flex flex-wrap gap-2">{SPORTS.map((sport) => <label key={sport} className="inline-flex min-h-11 items-center gap-2 rounded-card border border-line px-3 text-ui text-ink"><input type="checkbox" checked={sports.includes(sport)} onChange={() => setSports((current) => current.includes(sport) ? current.filter((item) => item !== sport) : [...current, sport])} />{sportLabel(sport)}</label>)}</div>
          </fieldset>
          {error && <p role="alert" className="text-ui font-medium text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={closeForm} disabled={busy}>{t("acct.cancel")}</Button>
            <Button type="submit" disabled={busy || !name.trim() || !regionId || !validPosition}>{busy ? t("acct.sending") : t("acct.submit")}</Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog open={confirmDiscard} title={t("acct.discardTitle")} message={t("acct.discardMessage")} confirmText={t("acct.discard")} onCancel={() => setConfirmDiscard(false)} onConfirm={() => { resetForm(); setConfirmDiscard(false); setOpen(false); }} />

      {state.status === "loading" && state.items.length === 0 && <p role="status" className="py-8 text-center text-ui text-muted">{t("acct.loadingSubs")}</p>}
      {state.status === "error" && <div role="alert" className="rounded-card border border-line p-5 text-ui"><p>{state.error}</p><button type="button" onClick={() => void refreshSubmissions()} className="mt-3 min-h-11 font-semibold underline">{t("acct.retry")}</button></div>}
      {actionError && <p role="alert" className="text-ui text-danger">{actionError}</p>}
      {state.status === "ready" && state.items.length === 0 && <p className="rounded-card border border-dashed border-line px-6 py-10 text-center text-ui text-muted">{t("acct.noSubs")}</p>}
      {state.items.length > 0 && <ul className="space-y-3">{state.items.map((sub) => {
        const status = STATUS[sub.status] ?? { label: t("acct.statusUnknown"), cls: "bg-band text-muted" };
        return <li key={sub.id} className="rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="text-body font-semibold text-ink">{sub.name}</h2><p className="mt-1 text-caption text-muted">{t("acct.submittedOn", { date: new Date(sub.createdAt).toLocaleDateString(intlLocale()) })}</p></div><span className={`rounded-full px-3 py-1 text-caption font-semibold ${status.cls}`}>{status.label}</span></div>
          {sub.status === "pending" && <p className="mt-3 text-ui text-muted">{t("acct.waiting")}</p>}
          {sub.status === "merged" && !sub.publishedSpotId && <p className="mt-3 text-ui text-muted">{t("acct.mergedNote")}</p>}
          {sub.status === "rejected" && <p className="mt-3 text-ui text-muted">{sub.reviewNote ? t("acct.feedback", { note: sub.reviewNote }) : t("acct.notTaken")}</p>}
          {sub.publishedSpotId && <Link to={spotPath({ id: sub.publishedSpotId, name: sub.name })} className="mt-3 inline-flex min-h-11 items-center text-ui font-semibold text-ink underline">{t("acct.viewSpot")}</Link>}
          {sub.status === "pending" && <button type="button" onClick={() => setWithdrawId(sub.id)} className="mt-3 min-h-11 text-ui font-semibold text-ink underline">{t("acct.withdraw")}</button>}
        </li>;
      })}</ul>}
      {state.hasMore && <button type="button" disabled={state.status === "loading"} onClick={() => void loadMoreSubmissions()} className="min-h-11 rounded-card border border-line px-4 text-ui font-semibold text-ink">{state.status === "loading" ? t("acct.loading") : t("acct.loadMore")}</button>}
      <ConfirmDialog open={withdrawId !== null} title={t("acct.withdrawTitle")} message={t("acct.withdrawMessage")} confirmText={t("acct.withdrawConfirm")} onCancel={() => setWithdrawId(null)} onConfirm={() => void withdraw()} />
    </div>
    </AccountPage>
  );
}
