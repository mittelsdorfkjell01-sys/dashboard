import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useReducedMotion } from "framer-motion";
import { useTranslation } from "react-i18next";
import { CloseIcon, SearchIcon } from "../../lib/icons";
import { Wordmark } from "../ui";
import Segmented from "../ui/Segmented";
import { useRegions, useSpots } from "../../lib/hooks";
import { countryName } from "../../lib/flags";
import { sportLabel } from "../../lib/labels";
import { monthNames } from "../../lib/i18n/locale";
import { addRecent } from "../../lib/recentSearches";
import { spotPath } from "../../lib/spotRoutes";
import { keyboardLikelyOpen, useVisualViewportBox } from "../../lib/useVisualViewportBox";
import {
  buildSearchParams,
  EMPTY_SEARCH,
  rankNameMatches,
  saveSearchDraft,
  type SearchValue,
  type WhereSelection,
} from "../../lib/searchSubmit";

/** What the visitor came for (chosen 2026-12-04, prototype round 6):
 *  find a spot by name, or plan a trip — knowing where (→ when it runs
 *  there) or knowing when (→ where it runs then). */
export type TakeoverMode = "find" | "where" | "when";

const SPORTS = ["surf", "kitesurf", "windsurf", "wing"] as const;

// The house's slow step for the glide; the way back is quicker so closing
// never holds anyone up (same split as the former mobile sheet).
const OPEN_MS = 440;
const CLOSE_MS = 260;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

interface Row {
  key: string;
  label: string;
  sub: string;
  go: () => void;
}

/**
 * The search as a page of its own (2026-12-04). It replaces the landing's
 * floating panel (desktop) and bottom sheet (mobile): tapping the search bar
 * rebuilds the page around it instead of opening a mask on top. The bar glides
 * from where it sat to the top, the page ground fades in underneath, and the
 * choices settle in below it. The field stays put; only the list scrolls.
 *
 * It is a modal dialog for assistive tech (focus moves in and is contained,
 * Esc closes, focus returns to the opener) even though it looks like a page.
 */
export default function SearchTakeover({
  open,
  onClose,
  originRef,
  initialMode = "find",
}: {
  open: boolean;
  onClose: () => void;
  /** The control that opened it: the bar glides out of (and back into) it,
   *  and focus returns to it on close. */
  originRef?: { current: HTMLElement | null };
  initialMode?: TakeoverMode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const [mode, setMode] = useState<TakeoverMode>(initialMode);
  const [q, setQ] = useState("");
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [sport, setSport] = useState<string>("");
  const fieldRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  // Offset from the field's resting place to the opener, measured on open.
  const [glide, setGlide] = useState<{ x: number; y: number } | null>(null);

  const visualBox = useVisualViewportBox(open);
  const keyboardOpen = keyboardLikelyOpen(visualBox);

  // Mount on open; on close, play the way back first, then unmount and hand
  // focus back to the opener.
  useEffect(() => {
    if (open) {
      setMounted(true);
      setMode(initialMode);
      setQ("");
      return;
    }
    setShown(false);
    const previous = previousFocus.current;
    const timer = window.setTimeout(() => {
      setMounted(false);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    }, reduce ? 150 : CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open, reduce, initialMode]);

  // Measure before paint, so the first frame already sits on the opener and
  // the glide starts from there instead of jumping.
  useLayoutEffect(() => {
    if (!mounted || !open) return;
    const from = originRef?.current?.getBoundingClientRect();
    const to = fieldRef.current?.getBoundingClientRect();
    setGlide(from && to && from.width > 200 ? { x: from.left - to.left, y: from.top + from.height / 2 - (to.top + to.height / 2) } : null);
  }, [mounted, open, originRef]);

  // Flip to the open state a couple of frames after mount, so the browser has
  // painted the start state and the transition actually runs.
  useEffect(() => {
    if (!mounted || !open) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setShown(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [mounted, open]);

  // Page behaviour while open: no scrolling behind, Esc closes, Tab stays
  // inside, focus lands in the field once the glide has settled.
  useEffect(() => {
    if (!open) return;
    previousFocus.current = originRef?.current
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !rootRef.current) return;
      const focusable = Array.from(
        rootRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    const focusTimer = window.setTimeout(
      () => (inputRef.current ?? rootRef.current)?.focus({ preventScroll: true }),
      reduce ? 0 : OPEN_MS,
    );
    // Warm the results route while the visitor is still choosing.
    void import("../../pages/SearchResults").catch(() => undefined);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, originRef, reduce]);

  // Switching between the two typed modes keeps focus in the field.
  useEffect(() => {
    if (shown && mode !== "when") inputRef.current?.focus({ preventScroll: true });
  }, [mode, shown]);

  const { data: spots } = useSpots({}, mounted);
  const { data: regions } = useRegions(mounted);
  const regionById = useMemo(() => new Map((regions ?? []).map((r) => [r.id, r])), [regions]);
  const query = q.trim();

  const go = (path: string) => {
    navigate(path);
    onClose();
  };
  const toWhen = (where: WhereSelection | null, text: string) => {
    const value: SearchValue = { ...EMPTY_SEARCH, whereSel: where, whereText: text };
    saveSearchDraft(value);
    const params = buildSearchParams(value);
    // "Ich weiß, wohin" asks when — the results open on the wind months.
    params.set("view", "regionen");
    go(`/search?${params.toString()}`);
  };

  const rows = useMemo<Row[]>(() => {
    const spotRow = (spot: NonNullable<typeof spots>[number], toSpotPage: boolean): Row => {
      const region = regionById.get(spot.regionId ?? "");
      const country = spot.regionCountry ?? region?.country ?? null;
      return {
        key: `spot-${spot.id}`,
        label: spot.name,
        sub: [spot.regionName ?? region?.name, country ? countryName(country) ?? country : null].filter(Boolean).join(", "),
        go: () => {
          addRecent({ label: spot.name, kind: "spot", id: spot.uuid ?? spot.id, country });
          if (toSpotPage) go(spotPath(spot));
          else toWhen({ label: spot.name, kind: "spot", id: spot.uuid ?? spot.id }, spot.name);
        },
      };
    };
    if (mode === "find") {
      return query ? rankNameMatches(spots ?? [], query, (s) => s.name).slice(0, 8).map((s) => spotRow(s, true)) : [];
    }
    if (mode === "where") {
      const regionRows = (query ? rankNameMatches(regions ?? [], query, (r) => r.name) : regions ?? [])
        .slice(0, query ? 6 : 12)
        .map<Row>((r) => ({
          key: `region-${r.id}`,
          label: r.name,
          sub: r.country ? countryName(r.country) ?? r.country : "",
          go: () => {
            addRecent({ label: r.name, kind: "region", id: r.id, country: r.country });
            toWhen({ label: r.name, kind: "region", id: r.id }, r.name);
          },
        }));
      const spotRows = query ? rankNameMatches(spots ?? [], query, (s) => s.name).slice(0, 6).map((s) => spotRow(s, false)) : [];
      return [...regionRows, ...spotRows];
    }
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, query, spots, regions, regionById]);

  if (!mounted) return null;

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (rows[0]) rows[0].go();
    else if (mode === "where" && query) toWhen(null, query);
  };
  const showWhen = () => {
    const value: SearchValue = { ...EMPTY_SEARCH, when: { mode: "flex", month }, which: sport ? [sport] : [] };
    saveSearchDraft(value);
    go(`/search?${buildSearchParams(value).toString()}`);
  };

  const months = monthNames();
  const glideOn = reduce ? null : glide;
  const fieldStyle: CSSProperties = {
    transform: shown || !glideOn ? "none" : `translate(${glideOn.x}px, ${glideOn.y}px)`,
    transition: reduce ? undefined : `transform ${shown ? OPEN_MS : CLOSE_MS}ms ${EASE}`,
  };
  const groundStyle: CSSProperties = {
    opacity: shown ? 1 : 0,
    transition: `opacity ${shown ? (reduce ? 150 : 320) : reduce ? 150 : CLOSE_MS}ms ${EASE}`,
  };
  // Without a glide (reduced motion, no opener) the bar fades with the rest.
  const barFade: CSSProperties = glideOn ? {} : groundStyle;
  const stagger = (i: number) => ({ "--i": i, "--swd-stagger-start": "160ms" }) as CSSProperties;
  const tripMode = mode === "find" ? null : mode;

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("search.search")}
      tabIndex={-1}
      data-shown={shown}
      className="fixed inset-x-0 top-0 z-sheet flex flex-col outline-none"
      style={visualBox ? { top: visualBox.top, height: visualBox.height } : { bottom: 0 }}
    >
      {/* The page ground rising under the bar — this, not a sheet, is what
          turns the landing into the search. */}
      <div aria-hidden className="absolute inset-0 bg-page" style={groundStyle} />

      <div className="relative mx-auto flex w-full max-w-content flex-col px-4 pt-3 sm:px-6 sm:pt-6">
        <div className="flex min-h-11 items-center justify-between gap-3" style={groundStyle}>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("search.close")}
            className="back-glyph focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink"
          >
            <CloseIcon className="text-body" />
          </button>
          <span className="select-none leading-none" aria-hidden>
            <Wordmark size="md" />
          </span>
          <span className="w-11" aria-hidden />
        </div>

        {/* The bar — the same frame the visitor tapped, now the field. */}
        <div ref={fieldRef} className="mt-4 sm:mt-6" style={{ ...fieldStyle, ...barFade }}>
          {mode === "when" ? (
            <div className="flex h-14 items-center gap-3 rounded-card border border-line bg-surface px-5 text-body text-ink">
              <span className="shrink-0 text-ui font-semibold text-accent">{t("search.takeover.whenField")}</span>
              <span className="min-w-0 truncate">
                {months[month - 1]} · {sport ? sportLabel(sport) : t("search.all")}
              </span>
            </div>
          ) : (
            <form role="search" onSubmit={onSubmit} className="flex h-14 items-center gap-3 rounded-card border border-line bg-surface px-5">
              <SearchIcon className="shrink-0 text-lead text-ink" />
              <input
                ref={inputRef}
                type="search"
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder={mode === "find" ? t("search.takeover.findPlaceholder") : t("search.takeover.wherePlaceholder")}
                aria-label={mode === "find" ? t("search.takeover.findPlaceholder") : t("search.takeover.wherePlaceholder")}
                enterKeyHint="search"
                autoComplete="off"
                className="search-plain min-w-0 flex-1 border-0 bg-transparent text-body text-ink outline-none ring-0 placeholder:text-muted focus:outline-none focus:ring-0"
              />
            </form>
          )}
        </div>

        <div className="swd-stagger-item mt-4 flex flex-wrap items-center gap-2" style={stagger(0)}>
          <Segmented<"find" | "trip">
            label={t("search.takeover.mode")}
            value={mode === "find" ? "find" : "trip"}
            onChange={(next) => setMode(next === "find" ? "find" : tripMode ?? "where")}
            options={[
              { id: "find", label: t("search.takeover.find") },
              { id: "trip", label: t("search.takeover.trip") },
            ]}
          />
          {tripMode && (
            <Segmented<"where" | "when">
              label={t("search.takeover.tripKind")}
              value={tripMode}
              onChange={setMode}
              options={[
                { id: "where", label: t("search.takeover.knowWhere") },
                { id: "when", label: t("search.takeover.knowWhen") },
              ]}
            />
          )}
        </div>
      </div>

      {/* Only this part scrolls; the bar and the switches stay put. */}
      <div
        data-lenis-prevent
        className="relative min-h-0 flex-1 overflow-y-auto"
        style={{ overscrollBehaviorY: "contain" }}
      >
        <div className="swd-stagger-item mx-auto w-full max-w-content px-4 pb-8 pt-4 sm:px-6" style={stagger(1)}>
          {mode === "when" ? (
            <div className="flex flex-col gap-6">
              <fieldset>
                <legend className="text-ui font-medium text-muted">{t("search.takeover.month")}</legend>
                <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6">
                  {months.map((name, index) => {
                    const on = month === index + 1;
                    return (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setMonth(index + 1)}
                        className={`min-h-11 rounded-card px-2 text-ui font-medium transition-colors ${on ? "bg-teal text-white" : "bg-tile text-ink hover:bg-band"}`}
                      >
                        {name.slice(0, 3)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              <fieldset>
                <legend className="text-ui font-medium text-muted">{t("search.takeover.sport")}</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {SPORTS.map((value) => {
                    const on = sport === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setSport(on ? "" : value)}
                        className={`min-h-11 rounded-card px-4 text-ui font-medium transition-colors ${on ? "bg-teal text-white" : "bg-tile text-ink hover:bg-band"}`}
                      >
                        {sportLabel(value)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              <div className="flex justify-end" hidden={keyboardOpen}>
                <button
                  type="button"
                  onClick={showWhen}
                  className="inline-flex min-h-12 items-center gap-2 rounded-card bg-teal px-6 text-body font-medium text-white transition-colors hover:bg-teal-hover"
                >
                  <SearchIcon className="text-lead" />
                  {t("search.takeover.showRegions")}
                </button>
              </div>
            </div>
          ) : rows.length ? (
            <ul className="flex flex-col">
              {rows.map((row) => (
                <li key={row.key}>
                  <button
                    type="button"
                    onClick={row.go}
                    className="flex min-h-11 w-full flex-col items-start rounded-card px-2 py-2.5 text-left transition-colors hover:bg-tile active:bg-tile"
                  >
                    <span className="block w-full truncate text-body font-medium text-ink">{row.label}</span>
                    {row.sub && <span className="block w-full truncate text-ui text-muted">{row.sub}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : query ? (
            <p className="px-2 py-2 text-ui text-muted">{t("search.noMatches")}</p>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
