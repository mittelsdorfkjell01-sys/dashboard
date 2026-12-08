import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { isVisited, markVisited, unmarkVisited, VISITS_EVENT } from "../lib/account";
import { AccountVisitedIcon } from "../lib/icons";

/**
 * "Spots besucht" — a compact round check-in that records a `session_checkin`
 * event for this spot (replaces the old inline "War heute hier" panel). Same
 * round icon chassis as the save/share buttons in the same row; the pin icon
 * matches the account menu's "Spots besucht" entry. Once tapped it settles into
 * an active (filled) state to confirm the visit.
 */
export default function VisitedButton({ spotId }: { spotId: string }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [visited, setVisited] = useState(() => isVisited(spotId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setVisited(isVisited(spotId));
    window.addEventListener(VISITS_EVENT, sync);
    return () => window.removeEventListener(VISITS_EVENT, sync);
  }, [spotId]);

  const onClick = async () => {
    if (!user) {
      const here = location.pathname + location.search + location.hash;
      navigate(`/anmelden?redirect=${encodeURIComponent(here)}`);
      return;
    }
    if (busy) return;
    setBusy(true); setError(null);
    try {
      if (visited) await unmarkVisited(spotId);
      else await markVisited(spotId);
    } catch { setError(t("visits.actionFailed")); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(null), 5000);
    return () => window.clearTimeout(timer);
  }, [error]);

  return (
    <span className="relative inline-flex">
    <button
      type="button"
      onClick={() => void onClick()}
      aria-busy={busy}
      aria-pressed={visited}
      aria-label={visited ? t("visits.remove") : t("visits.add")}
      title={visited ? t("visits.added") : t("visits.add")}
      className={`relative grid h-11 w-11 place-items-center overflow-hidden rounded-full border transition-[background-color,border-color,transform] duration-fast active:scale-[0.97] motion-reduce:active:scale-100 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
        visited ? "border-ink" : "border-line hover:bg-band"
      }`}
    >
      {/* The ink disc grows from the centre; the glyph turns white after it. */}
      <span aria-hidden="true" data-on={visited} className="swd-grow-disc absolute inset-0 rounded-full bg-ink" />
      <AccountVisitedIcon data-on={visited} className={`swd-grow-glyph relative text-lead ${visited ? "text-white" : "text-ink"}`} />
    </button>
    {error && <span role="alert" className="absolute left-0 top-full z-10 mt-1 w-44 swd-drop-in rounded-card bg-danger-bg p-2 text-caption text-danger">{error}</span>}
    </span>
  );
}
