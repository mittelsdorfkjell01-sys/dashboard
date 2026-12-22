import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { FAVORITES_EVENT, syncSavedMarker } from "../lib/account";
import { deletesUnvisitedStorage, wasGuestSavedDeleted } from "../lib/guestSaved";
import { HELP_ANCHOR } from "../lib/infoSections";
import { CloseIcon } from "../lib/icons";

/** Sent by the save button on a guest's very first save. */
export const FIRST_SAVE_EVENT = "swd:first-guest-save";

/**
 * Two short notes for visitors without an account, never both at once:
 *  • after the first saved spot: it is kept in this browser (Safari deletes
 *    that after a week without a visit, so there the note says so);
 *  • when the browser has deleted the list. It returns until it is closed
 *    or a new spot is saved, then never again for that list.
 */
export default function SavedNotice() {
  const { t } = useTranslation();
  const { user, ready } = useAuth();
  const location = useLocation();
  const [note, setNote] = useState<"first" | "deleted" | null>(null);

  useEffect(() => {
    if (!ready) return;
    if (user) {
      setNote(null);
      return;
    }
    if (wasGuestSavedDeleted()) setNote("deleted");
    const onFirst = () => setNote("first");
    // Something is saved again: the old loss is no longer news.
    const onSaved = () => setNote((now) => (now === "deleted" && !wasGuestSavedDeleted() ? null : now));
    window.addEventListener(FIRST_SAVE_EVENT, onFirst);
    window.addEventListener(FAVORITES_EVENT, onSaved);
    return () => {
      window.removeEventListener(FIRST_SAVE_EVENT, onFirst);
      window.removeEventListener(FAVORITES_EVENT, onSaved);
    };
  }, [ready, user]);

  if (!note || /^\/(admin|anmelden|bestaetigen|passwort)/.test(location.pathname)) return null;

  const close = () => {
    if (note === "deleted") syncSavedMarker(false);
    setNote(null);
  };
  const text = note === "deleted"
    ? t("favorites.notice.deleted")
    : deletesUnvisitedStorage() ? t("favorites.notice.firstSafari") : t("favorites.notice.first");
  const register = `/anmelden?mode=register&redirect=${encodeURIComponent(location.pathname + location.search)}`;

  return (
    <div
      role="status"
      className="swd-drop-in fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-overlay mx-auto max-w-md rounded-card bg-surface p-5 pr-14 text-ink shadow-float"
    >
      <p className="text-ui">{text}</p>
      <div className="mt-1 flex flex-wrap gap-x-5">
        <Link to={register} onClick={close} className="inline-flex min-h-11 items-center text-ui font-medium underline underline-offset-4">
          {t("favorites.notice.createAccount")}
        </Link>
        <Link to={`/fragen#${HELP_ANCHOR.savedSpots}`} onClick={close} className="inline-flex min-h-11 items-center text-ui text-muted underline underline-offset-4 hover:text-ink">
          {t("favorites.notice.more")}
        </Link>
      </div>
      <button type="button" onClick={close} aria-label={t("common.close")} className="absolute right-1.5 top-1.5 grid h-11 w-11 place-items-center rounded-full text-muted hover:text-ink">
        <CloseIcon width={20} height={20} />
      </button>
    </div>
  );
}
