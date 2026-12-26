import { useRef, useState } from "react";
import { t } from "i18next";
import { SearchIcon } from "../lib/icons";
import type { WhereSelection } from "../lib/searchSubmit";
import LazySearchPanel, { preloadSearchPanel } from "./search/LazySearchPanel";

/**
 * Desktop search entry: the large bar in the landing hero, or the compact pill
 * docked in the header once scrolled. Tapping either grows the one search
 * panel out of it (see SearchPanel); phones use MobileSearchTrigger, which
 * opens the same panel. The panel hides the entry while it is up.
 */
export default function SearchBar({
  variant = "hero",
  onResolve,
}: {
  variant?: "hero" | "pill";
  /** When set, a pick is handed back instead of opening the results page. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [initialText, setInitialText] = useState("");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const show = (text = "") => {
    setInitialText(text);
    setLoaded(true);
    setOpen(true);
  };
  // Warm the panel's chunk on intent, so the first open does not wait for it.
  const warm = () => void preloadSearchPanel().catch(() => undefined);

  return (
    <>
      {variant === "pill" ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => show()}
          onPointerEnter={warm}
          onFocus={warm}
          className="flex min-h-11 max-w-full items-center gap-2.5 rounded-card border border-line bg-surface py-1 pl-4 pr-1 text-ui font-medium text-ink shadow-card transition-shadow hover:shadow-float"
        >
          <span data-fold-label className="truncate">{t("search.searchVerb")}</span>
          <span className="grid h-7 w-7 shrink-0 place-items-center text-ink">
            <SearchIcon className="text-ui" />
          </span>
        </button>
      ) : (
        <div className="relative">
          {/* The bar is the panel folded shut: "Jetzt suchen" and the bare
              lupe in the bar's own ink (white on the dark bar, ink on the
              light one). Since 2026-12-24 as before the pill: 56px tall, the
              content width, 12px corners, no disc behind the lupe. The glass
              is its own layer and the header pill's word waits, hidden, at the
              label's place: the scroll morph into the header (lib/searchMorph)
              fades between the two. */}
          <button
            ref={triggerRef}
            type="button"
            onClick={() => show()}
            onPointerEnter={warm}
            onFocus={warm}
            className="relative isolate flex h-14 w-full items-center gap-3 rounded-search pl-[1.375rem] pr-4 text-left"
          >
            <span aria-hidden data-morph-chrome className="hero-glass pointer-events-none absolute inset-0 -z-10 rounded-[inherit]" />
            <span data-fold-label className="hero-glass-hint flex-1 truncate text-body">
              {t("search.searchNow")}
            </span>
            <span
              aria-hidden
              data-morph-end-label
              className="hero-glass-lupe pointer-events-none absolute left-[1.375rem] top-1/2 -mt-2.5 whitespace-nowrap text-ui font-medium leading-5 opacity-0"
            >
              {t("search.searchVerb")}
            </span>
            <span className="hero-glass-lupe grid h-8 w-8 shrink-0 place-items-center">
              <SearchIcon className="text-lead" />
            </span>
          </button>
        </div>
      )}
      {loaded && (
        <LazySearchPanel
          open={open}
          onClose={() => setOpen(false)}
          returnFocusRef={triggerRef}
          onResolve={onResolve}
          initialText={initialText}
        />
      )}
    </>
  );
}
