import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import LazySearchPanel, { preloadSearchPanel } from "../components/search/LazySearchPanel";
import { SearchIcon } from "../lib/icons";
import type { WhereSelection } from "../lib/searchSubmit";

/**
 * The map's search: the lupe on the right of the top row, mirroring the back
 * arrow on the left. Since 2026-12-28 it is the same control as that arrow
 * (`.back-glyph`, "Hohe Kapsel"): the bare lupe at rest, the upright capsule
 * growing in as a mouse comes near, always standing on touch. A tap opens the
 * search panel straight out of the lupe, in one go. Before (2026-12-26, "Zur
 * Mitte, dann auf"), the disc first rolled to the middle of the row and opened
 * into a slim field, and only then did the panel grow out of that field.
 */
export default function MapSearch({
  onResolve,
}: {
  /** A pick is handed back: the map flies to it instead of opening results. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
}) {
  const { t } = useTranslation();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const warm = () => void preloadSearchPanel().catch(() => undefined);
  const show = () => {
    if (open) return;
    warm();
    setLoaded(true);
    setOpen(true);
  };

  return (
    <div className="swd-pm-search">
      <button
        ref={buttonRef}
        type="button"
        className="back-glyph swd-pm-search-disc"
        aria-label={t("search.searchNow")}
        aria-expanded={open}
        onClick={show}
        onPointerEnter={warm}
        onFocus={warm}
      >
        <SearchIcon aria-hidden />
      </button>
      {loaded && (
        <LazySearchPanel open={open} onClose={() => setOpen(false)} returnFocusRef={buttonRef} onResolve={onResolve} />
      )}
    </div>
  );
}
