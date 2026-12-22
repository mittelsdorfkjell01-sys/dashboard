import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { AccountError, isFavorite, toggleFavorite, FAVORITES_EVENT } from "../lib/account";
import { claimFirstSaveHint } from "../lib/guestSaved";
import { FIRST_SAVE_EVENT } from "./SavedNotice";
import { BookmarkIcon, BookmarkFilledIcon } from "../lib/icons";
import type { Spot } from "../lib/types";
import { t } from "i18next";

/** Compact save/bookmark toggle (no label). Signed in it writes to the
 *  account, without an account to this browser (lib/account decides); the very
 *  first guest save explains that once (SavedNotice).
 *  Optimistic: the mark fills the moment it is tapped (toggleFavorite flips
 *  the cache first) and drains back with one factual line if the server
 *  refuses. A second tap while a request is open is ignored, not queued. */
export default function FavoriteButton({ spot }: { spot: Spot }) {
  const id = spot.uuid ?? spot.id;
  const { user, ready } = useAuth();
  const [fav, setFav] = useState(() => isFavorite(id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setFav(isFavorite(id));
    window.addEventListener(FAVORITES_EVENT, sync);
    return () => window.removeEventListener(FAVORITES_EVENT, sync);
  }, [id]);

  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await toggleFavorite({ id, name: spot.name, region: spot.region, sports: spot.sports });
      if (saved && ready && !user && claimFirstSaveHint()) window.dispatchEvent(new Event(FIRST_SAVE_EVENT));
    } catch (reason) {
      setError(reason instanceof AccountError && !user ? reason.message : t("spot.favorite.failed"));
    } finally {
      setBusy(false);
    }
  };

  // The refusal line stays long enough to read, then leaves on its own.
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
      aria-pressed={fav}
      aria-label={fav ? t("spot.favorite.remove") : t("spot.favorite.add")}
      title={fav ? t("spot.favorite.saved") : t("spot.favorite.add")}
      className="grid h-11 w-11 place-items-center rounded-full border border-line text-ink transition-[background-color,transform] duration-fast hover:bg-band active:scale-[0.97] active:bg-band motion-reduce:active:scale-100 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      {/* Both glyphs stay mounted; the filled one rises from the bottom
          inside the outline (Variante A) and drains back on a refusal. */}
      <BookmarkIcon className="col-start-1 row-start-1 text-lead" />
      <BookmarkFilledIcon
        data-on={fav}
        className="swd-fill-up col-start-1 row-start-1 text-lead"
      />
    </button>
    {error && <span role="alert" className="absolute left-0 top-full z-10 mt-1 w-44 swd-drop-in rounded-card bg-danger-bg p-2 text-caption text-danger">{error}</span>}
    </span>
  );
}
