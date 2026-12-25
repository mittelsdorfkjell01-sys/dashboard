import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import MobileSearchTrigger from "./MobileSearchTrigger";
import SearchBar from "./SearchBar";
import LazySearchPanel from "./search/LazySearchPanel";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import type { WhereSelection } from "../lib/searchSubmit";

/**
 * The public map's search entry (2026-12-25): the landing page's search bar,
 * centred at the top of the map — the same entries (desktop SearchBar, phone
 * MobileSearchTrigger), radius, colours and morph into the one search panel.
 * Only the result differs: a pick is handed back through `onResolve` and the
 * map flies to the spot instead of opening the results page.
 *
 * One variant is rendered per viewport (useDesktopViewport), never both with
 * CSS hiding: a hidden entry's panel kept its outside-click handler alive.
 * Before 2026-12-25 this was the bare lupe in the top-right corner.
 */
export default function Header({
  onResolve,
}: {
  /** Submitting hands the picked place back instead of navigating to the
   *  results page — the map moves its camera to it instead. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
}) {
  const { t } = useTranslation();
  const desktop = useDesktopViewport();
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileSearchLoaded, setMobileSearchLoaded] = useState(false);
  const mobileSearchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const openMobileSearch = (trigger: HTMLButtonElement) => {
    mobileSearchTriggerRef.current = trigger;
    setMobileSearchLoaded(true);
    setMobileSearchOpen(true);
  };

  if (desktop) return <SearchBar onResolve={onResolve} />;
  return (
    <>
      <MobileSearchTrigger onClick={openMobileSearch} label={t("search.searchNow")} />
      {mobileSearchLoaded && (
        <LazySearchPanel
          open={mobileSearchOpen}
          onClose={() => setMobileSearchOpen(false)}
          returnFocusRef={mobileSearchTriggerRef}
          onResolve={onResolve}
        />
      )}
    </>
  );
}
