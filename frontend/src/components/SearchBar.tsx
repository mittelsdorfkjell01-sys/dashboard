import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { t } from "i18next";
import { SearchIcon } from "../lib/icons";
import { useRegions } from "../lib/hooks";
import { searchExamples } from "../lib/searchExamples";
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
  // Hero only: example pills under the bar, from the same source as the open
  // panel's examples. The region list waits until the browser is idle, so it
  // never competes with the hero photo; the panel then shows it from the cache
  // straight away (and revalidates, as it always has).
  const hero = variant === "hero";
  const [examplesWanted, setExamplesWanted] = useState(false);
  useEffect(() => {
    if (!hero) return;
    const wake = () => setExamplesWanted(true);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(wake, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(wake, 1200);
    return () => window.clearTimeout(id);
  }, [hero]);
  const { data: regions, loading: regionsLoading } = useRegions(examplesWanted);
  const examples = useMemo(
    () => (examplesWanted && !regionsLoading ? searchExamples(regions, 4) : []),
    [examplesWanted, regionsLoading, regions],
  );
  // Warm the panel's chunk on intent, so the first open does not wait for it.
  const warm = () => void import("./search/SearchPanel");

  return (
    <>
      {variant === "pill" ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => show()}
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
        <div className="relative">
          <button
            ref={triggerRef}
            type="button"
            onClick={() => show()}
            onPointerEnter={warm}
            onFocus={warm}
            className={`hero-glass flex h-11 w-full items-center gap-2.5 rounded-full py-1.5 pl-5 pr-1.5 text-left ${
              open ? "invisible" : ""
            }`}
          >
            <span data-fold-label className="hero-glass-hint flex-1 truncate text-ui">
              {t("search.panel.fieldLabel")}
            </span>
            <span className="hero-glass-disc grid h-8 w-8 shrink-0 place-items-center rounded-full">
              <SearchIcon className="text-ui" />
            </span>
          </button>
          {/* Absolutely placed, so the pills arriving later never move the
              vertically centred bar. */}
          {examples.length > 0 && (
            <div
              aria-label={t("search.panel.examples")}
              role="group"
              className={`hero-glass-chips absolute inset-x-0 top-full mt-3 flex flex-wrap justify-center gap-1.5 ${
                open ? "invisible" : ""
              }`}
            >
              {examples.map((label) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => show(label)}
                  onPointerEnter={warm}
                  onFocus={warm}
                  className="hero-glass-chip min-h-8 rounded-full px-3.5 text-caption font-medium transition-colors"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {loaded && (
        <Suspense fallback={null}>
          <SearchPanel
            open={open}
            onClose={() => setOpen(false)}
            returnFocusRef={triggerRef}
            onResolve={onResolve}
            initialText={initialText}
          />
        </Suspense>
      )}
    </>
  );
}
