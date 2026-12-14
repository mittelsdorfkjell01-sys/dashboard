import { lazy, Suspense, useRef, useState } from "react";
import { t } from "i18next";
import { SearchIcon } from "../lib/icons";
import type { WhereSelection } from "../lib/searchSubmit";

const SearchPanel = lazy(() => import("./search/SearchPanel"));

/**
 * Desktop search entry: the large bar in the landing hero, or the compact pill
 * docked in the header once scrolled. Tapping either grows the one search
 * panel out of it (see SearchPanel); phones use MobileSearchTrigger, which
 * opens the same panel.
 */
export default function SearchBar({
  variant = "hero",
  whereOnly = false,
  onResolve,
}: {
  variant?: "hero" | "pill";
  /** Place-only search (the map): the panel has no Entdecken tab. */
  whereOnly?: boolean;
  /** When set, a pick is handed back instead of opening the results page. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const show = () => {
    setLoaded(true);
    setOpen(true);
  };
  // Warm the panel's chunk on intent, so the first open does not wait for it.
  const warm = () => void import("./search/SearchPanel");

  return (
    <>
      {variant === "pill" ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={show}
          onPointerEnter={warm}
          onFocus={warm}
          className={`flex min-h-11 max-w-full items-center gap-2.5 rounded-card border border-line bg-surface py-1 pl-4 pr-1 text-ui font-medium text-ink shadow-card transition-shadow hover:shadow-float ${
            open ? "invisible" : ""
          }`}
        >
          <span data-fold-label className="truncate">{t("search.searchVerb")}</span>
          <span className="grid h-7 w-7 shrink-0 place-items-center text-ink">
            <SearchIcon className="text-ui" />
          </span>
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={show}
          onPointerEnter={warm}
          onFocus={warm}
          className={`flex h-14 w-full items-center gap-3 rounded-card border border-line bg-surface p-1 pl-5 text-left shadow-float ${
            open ? "invisible" : ""
          }`}
        >
          <span data-fold-label className="flex-1 truncate text-body text-muted">
            {t("search.panel.fieldLabel")}
          </span>
          <span className="grid h-12 w-12 shrink-0 place-items-center text-ink">
            <SearchIcon className="text-lead" />
          </span>
        </button>
      )}
      {loaded && (
        <Suspense fallback={null}>
          <SearchPanel
            open={open}
            onClose={() => setOpen(false)}
            returnFocusRef={triggerRef}
            whereOnly={whereOnly}
            onResolve={onResolve}
          />
        </Suspense>
      )}
    </>
  );
}
