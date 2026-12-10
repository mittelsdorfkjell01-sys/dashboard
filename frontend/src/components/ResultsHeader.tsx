import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Wordmark } from "./ui";
import AccountMenu from "./AccountMenu";
import { SearchIcon } from "../lib/icons";
import { t } from "i18next";

const SearchTakeover = lazy(() => import("./search/SearchTakeover"));

/**
 * Header for the search results page: logo left, search pill centred, account
 * menu right — all three visible at once (unlike LandingHeader, which docks
 * the pill in on scroll). Tapping the pill rebuilds the page into the same
 * search the landing opens (SearchTakeover, since 2026-12-04). The opaque bar stays visible while the page scrolls,
 * on desktop and mobile alike, so navigation, search and account access remain
 * in one predictable place.
 */
export default function ResultsHeader() {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoaded, setSearchLoaded] = useState(false);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const openSearch = (trigger: HTMLButtonElement) => {
    searchTriggerRef.current = trigger;
    setSearchLoaded(true);
    setSearchOpen(true);
  };
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  return (
    <>
    <header
      className="pointer-events-none fixed inset-x-0 top-0 z-header bg-surface"
    >
      <div className="mx-auto max-w-page px-4 py-5 sm:px-8 sm:pt-6 sm:pb-2">
        <div className="pointer-events-auto relative grid grid-cols-[auto_1fr_auto] items-center gap-4">
          <Link
            to="/"
            className="inline-flex min-h-11 select-none items-center leading-none"
          >
            <Wordmark size="md" />
          </Link>

          <div className="hidden min-w-0 justify-center sm:flex">
            <button
              type="button"
              onClick={(event) => openSearch(event.currentTarget)}
              className={`flex min-h-11 max-w-full items-center gap-2.5 rounded-card border border-line bg-surface py-1 pl-4 pr-1 text-ui font-medium text-ink shadow-card transition-shadow hover:shadow-float ${searchOpen ? "invisible" : ""}`}
            >
              <span className="truncate">{t("search.takeover.trigger")}</span>
              <span className="grid h-7 w-7 shrink-0 place-items-center text-ink">
                <SearchIcon className="text-ui" />
              </span>
            </button>
          </div>

          {/* Mobile: icon-only, centred on the header row itself (not the
              middle grid track, which is off-centre — logo and account menu
              aren't the same width). On narrow phones the true centre lies
              inside the wordmark (≈10.7rem wide from the row's left edge): at
              320px the glyph sat on "data" and at 360–390px its 44px target
              still overlapped the logo link. `max()` keeps it centred where
              there is room and otherwise slides it just clear of the logo. */}
          <button
            type="button"
            onClick={(event) => openSearch(event.currentTarget)}
            aria-label={t("ui.openSearch")}
            className="absolute left-[max(50%,12.5rem)] top-1/2 grid h-11 w-11 -translate-x-1/2 -translate-y-1/2 place-items-center text-ink active:scale-[0.97] sm:hidden"
          >
            <SearchIcon className="text-lead" />
          </button>

          <div className="justify-self-end">
            <AccountMenu />
          </div>
        </div>
      </div>
    </header>
    {searchLoaded && (
      <Suspense fallback={null}>
        <SearchTakeover open={searchOpen} onClose={closeSearch} originRef={searchTriggerRef} />
      </Suspense>
    )}
    </>
  );
}
