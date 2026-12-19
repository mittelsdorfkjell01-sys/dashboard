import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { t } from "i18next";
import { CloseIcon, SearchIcon } from "../../lib/icons";
import { useRegions, useSpots } from "../../lib/hooks";
import { sportLabel } from "../../lib/labels";
import { monthNames, weekdayShort } from "../../lib/i18n/locale";
import { addRecent, getRecent } from "../../lib/recentSearches";
import {
  EMPTY_SEARCH,
  buildSearchParams,
  loadSearchDraft,
  rankNameMatches,
  saveSearchDraft,
  type WhereSelection,
} from "../../lib/searchSubmit";
import {
  DISCOVER_DISCIPLINES,
  DISCOVER_LEVELS,
  DISCOVER_SPORTS,
  DISCOVER_STAYS,
  DISCOVER_WATERS,
  EMPTY_DISCOVER,
  discoverFromParams,
  discoverToParams,
  disciplineOptions,
  pruneDisciplines,
  type DiscoverStay,
  type DiscoverValue,
} from "../../lib/discoverQuery";
import Segmented from "../ui/Segmented";
import {
  ISO,
  dayLabel,
  discLabel,
  levelLabel,
  monthShort,
  monthsLabel,
  nextTwelveMonths,
  parseIso,
  stayLabel,
  waterLabel,
  whatSummary,
  whenSummary,
} from "../../lib/discoverLabels";

/**
 * The site's one search (2026-12-13, prototype docs/concepts/search-prototype).
 *
 * Tapping a search entry grows ONE surface out of it: it keeps the entry's top
 * edge and widens/drops downward (never jumps up), and it has a fixed size —
 * typing, the suggestion list or switching tabs never resize it. Two tabs sit
 * inside it, "Reiter mit Strich" like Info | Daten:
 *
 *  - Spot suchen: one field for spot, region, country or place. Example chips
 *    give way to live suggestions (word starts, accents ignored); the list only
 *    ever shows as many rows as fit, so nothing scrolls.
 *  - Entdecken: Wann (Genau | Flexibel: months + stay length) and Was (sport,
 *    discipline, level, water). Everything optional; the two tabs search
 *    separately. On phones Wann and Was fold: one is open, the other shows its
 *    choice in its header.
 *
 * On phones the surface grows from the entry to the whole screen (no corners,
 * a close disc top right), like the sheet before it. On larger screens it is
 * a fixed-size panel chosen so it sits on the screen without scrolling; the
 * landing places its search bar so that it fits (see `.landing-search-at`).
 */

const EASE = "cubic-bezier(.22,1,.36,1)";
const MORPH_MS = 460;
const DESKTOP_BODY_H = 476;
const TABS_H = 52;
const PHONE_QUERY = "(max-width: 639px)";
const DISCOVER_DRAFT_KEY = "swd.discover-draft.v1";

type Mode = "spot" | "discover";
type Rect = { top: number; left: number; width: number; height: number };
type Phase = "closed" | "from" | "open" | "closing";

function rectOf(el: HTMLElement | null | undefined): Rect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

function visibleHeight(): number {
  return window.visualViewport?.height ?? window.innerHeight;
}

function targetRect(anchor: Rect | null, phone: boolean, tabs: boolean): Rect {
  // Phones: the whole screen, like the full-screen sheet before it.
  if (phone) return { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
  const vw = document.documentElement.clientWidth;
  const vh = visibleHeight();
  const width = Math.min(1040, vw - 32);
  const left = Math.round((vw - width) / 2);
  const startTop = anchor ? anchor.top : 120;
  const want = DESKTOP_BODY_H + (tabs ? TABS_H : 0);
  const height = Math.min(want, vh - 32);
  const top = Math.max(16, Math.min(startTop, vh - height - 16));
  return { top, left, width, height };
}

function loadDiscoverDraft(): DiscoverValue {
  try {
    const raw = sessionStorage.getItem(DISCOVER_DRAFT_KEY);
    return raw ? { ...EMPTY_DISCOVER, ...(JSON.parse(raw) as Partial<DiscoverValue>) } : EMPTY_DISCOVER;
  } catch {
    return EMPTY_DISCOVER;
  }
}

function saveDiscoverDraft(v: DiscoverValue): void {
  try {
    sessionStorage.setItem(DISCOVER_DRAFT_KEY, JSON.stringify(v));
  } catch {
    /* private mode: the search itself still works */
  }
}

export default function SearchPanel({
  open,
  onClose,
  returnFocusRef,
  whereOnly = false,
  onResolve,
}: {
  open: boolean;
  onClose: () => void;
  /** The entry that opened the search: the panel grows out of it and gives
   *  focus back to it when it closes. */
  returnFocusRef?: { current: HTMLElement | null };
  /** Place-only search (the map): no tabs, no Entdecken. */
  whereOnly?: boolean;
  /** When set, a pick is handed back instead of opening the results page. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [phase, setPhase] = useState<Phase>("closed");
  const [from, setFrom] = useState<Rect | null>(null);
  const [to, setTo] = useState<Rect>(() => ({ top: 0, left: 0, width: 0, height: 0 }));
  const [fromRadius, setFromRadius] = useState("14px");
  const [phone, setPhone] = useState(false);
  const [reduce, setReduce] = useState(false);
  const [mode, setMode] = useState<Mode>("spot");
  const closeTimer = useRef<number | null>(null);
  const tabs = !whereOnly;

  // --- open / close ---------------------------------------------------------
  useLayoutEffect(() => {
    if (!open) {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      setPhase("closed");
      return;
    }
    const isPhone = window.matchMedia(PHONE_QUERY).matches;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const anchorEl = returnFocusRef?.current ?? null;
    const anchor = rectOf(anchorEl);
    const params = new URLSearchParams(location.search);
    setMode(!whereOnly && params.get("mode") === "entdecken" ? "discover" : "spot");
    setPhone(isPhone);
    setReduce(reduced);
    setFrom(anchor);
    setFromRadius(anchorEl ? getComputedStyle(anchorEl).borderRadius || "14px" : "14px");
    setTo(targetRect(anchor, isPhone, tabs));
    setPhase(anchor && !reduced ? "from" : "open");
    // `location` is read once per open on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (phase !== "from") return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setPhase("open"));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [phase]);

  const requestClose = useCallback(
    (restoreFocus = true) => {
      if (phase === "closed" || phase === "closing") return;
      const anchor = rectOf(returnFocusRef?.current);
      if (anchor && !reduce) setFrom(anchor);
      setPhase("closing");
      closeTimer.current = window.setTimeout(
        () => {
          setPhase("closed");
          onClose();
          // After the entry is visible again (it hides while the panel is up).
          if (restoreFocus) requestAnimationFrame(() => returnFocusRef?.current?.focus({ preventScroll: true }));
        },
        reduce || !anchor ? 140 : MORPH_MS - 40,
      );
    },
    [phase, reduce, onClose, returnFocusRef],
  );

  useEffect(() => () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  }, []);

  // Lock the page, Esc closes, the size follows the window.
  useEffect(() => {
    if (phase === "closed") return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestClose();
    };
    const onResize = () => {
      const isPhone = window.matchMedia(PHONE_QUERY).matches;
      setPhone(isPhone);
      setTo(targetRect(rectOf(returnFocusRef?.current), isPhone, tabs));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [phase, requestClose, returnFocusRef, tabs]);

  if (phase === "closed") return null;

  const atAnchor = (phase === "from" || phase === "closing") && from && !reduce;
  const rect = atAnchor && from ? from : to;
  const moving = !reduce && Boolean(from);
  const panelStyle: CSSProperties = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    borderRadius: atAnchor ? fromRadius : phone ? "0px" : "14px",
    transition: moving
      ? ["top", "left", "width", "height", "border-radius"].map((p) => `${p} ${MORPH_MS}ms ${EASE}`).join(",")
      : "opacity 140ms linear",
    opacity: reduce || !from ? (phase === "open" ? 1 : 0) : 1,
  };
  const contentShown = phase === "open";

  return createPortal(
    <div className="fixed inset-0 z-sheet" data-testid="search-panel-root">
      <div
        aria-hidden="true"
        onClick={() => requestClose()}
        className="absolute inset-0 bg-black/30 transition-opacity duration-slow"
        style={{ opacity: phase === "open" ? 1 : 0 }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("search.search")}
        data-testid="search-panel"
        className={`absolute overflow-hidden shadow-float ${mode === "discover" ? "bg-band" : "bg-surface"}`}
        style={panelStyle}
      >
        <div
          className="absolute left-0 top-0 flex flex-col"
          style={{
            width: to.width,
            height: to.height,
            ...(phone ? { paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" } : null),
            opacity: contentShown ? 1 : 0,
            transition: contentShown ? `opacity 200ms linear ${moving ? 200 : 0}ms` : "opacity 100ms linear",
          }}
        >
          {tabs ? (
            <ModeTabs mode={mode} onChange={setMode} onClose={phone ? () => requestClose() : undefined} />
          ) : (
            phone && (
              <div className="flex shrink-0 items-center justify-end px-3" style={{ height: TABS_H }}>
                <CloseDisc onClose={() => requestClose()} />
              </div>
            )
          )}
          <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {mode === "spot" ? (
              <SpotSearch
                ready={contentShown}
                phone={phone}
                onDone={(selection, text) => {
                  if (onResolve) {
                    onResolve(selection, text);
                    requestClose(false);
                    return;
                  }
                  const value = { ...EMPTY_SEARCH, ...loadSearchDraft(), whereText: text, whereSel: selection, when: null, which: [] };
                  saveSearchDraft(value);
                  navigate(`/search?${buildSearchParams(value).toString()}`);
                  requestClose(false);
                }}
              />
            ) : (
              <DiscoverForm
                phone={phone}
                initial={
                  new URLSearchParams(location.search).get("mode") === "entdecken"
                    ? discoverFromParams(new URLSearchParams(location.search))
                    : loadDiscoverDraft()
                }
                onSubmit={(value) => {
                  saveDiscoverDraft(value);
                  navigate(`/search?${discoverToParams(value).toString()}`);
                  requestClose(false);
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// --- tabs -------------------------------------------------------------------

/** "Reiter mit Strich": two tabs, a slate underline that glides with a slight spring. */
function CloseDisc({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" onClick={onClose} aria-label={t("search.close")} className="back-glyph">
      <CloseIcon />
    </button>
  );
}

function ModeTabs({
  mode,
  onChange,
  onClose,
}: {
  mode: Mode;
  onChange: (m: Mode) => void;
  /** Phones: the full-screen search closes from a disc beside the tabs. */
  onClose?: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const btn = listRef.current?.querySelector<HTMLElement>(`[data-mode="${mode}"] [data-label]`);
    const list = listRef.current;
    if (!btn || !list) return;
    const b = btn.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    setBar({ left: b.left - l.left - 8, width: b.width + 16 });
  }, [mode]);
  useEffect(() => {
    first.current = false;
  }, []);
  const items: { id: Mode; label: string }[] = [
    { id: "spot", label: t("search.panel.spotTab") },
    { id: "discover", label: t("search.panel.discoverTab") },
  ];
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = mode === "spot" ? "discover" : "spot";
    onChange(next);
    listRef.current?.querySelector<HTMLElement>(`[data-mode="${next}"]`)?.focus();
  };
  return (
    <div className="flex shrink-0 items-center border-b border-line bg-surface" style={{ height: TABS_H }}>
      <div
        ref={listRef}
        role="tablist"
        aria-label={t("search.panel.tabs")}
        className="relative flex h-full flex-1 justify-center"
      >
        {items.map((item) => {
          const active = item.id === mode;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              data-mode={item.id}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => onChange(item.id)}
              onKeyDown={onKey}
              className="relative flex h-full min-w-[140px] flex-1 items-center justify-center px-4 text-ui sm:flex-none"
            >
              <span className="relative grid">
                <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-medium">{item.label}</span>
                <span
                  data-label
                  className={`col-start-1 row-start-1 text-center transition-colors duration-base ${active ? "font-medium text-ink" : "text-ink-soft"}`}
                >
                  {item.label}
                </span>
              </span>
            </button>
          );
        })}
        {bar && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 h-[3px] rounded-full bg-teal"
            style={{
              left: bar.left,
              width: bar.width,
              transition: first.current ? "none" : "left 420ms cubic-bezier(.3,1.25,.4,1), width 420ms cubic-bezier(.3,1.25,.4,1)",
            }}
          />
        )}
      </div>
      {onClose && (
        <span className="grid shrink-0 pr-3">
          <CloseDisc onClose={onClose} />
        </span>
      )}
    </div>
  );
}

// --- Spot suchen --------------------------------------------------------------

interface Entry {
  key: string;
  kind: "spot" | "region" | "country";
  label: string;
  sub: string;
  selection: WhereSelection | null;
}

const KIND_ORDER = { spot: 0, region: 1, country: 2 } as const;

function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss");
}

function SpotSearch({
  ready,
  phone,
  onDone,
}: {
  ready: boolean;
  phone: boolean;
  onDone: (selection: WhereSelection | null, text: string) => void;
}) {
  const [text, setText] = useState("");
  const [listOn, setListOn] = useState(false);
  const [active, setActive] = useState(-1);
  const [rows, setRows] = useState(8);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { data: spots } = useSpots({ limit: 100 });
  const { data: regions } = useRegions();

  useEffect(() => {
    if (ready && !phone) inputRef.current?.focus({ preventScroll: true });
  }, [ready, phone]);

  const entries = useMemo<Entry[]>(() => {
    const regionById = new Map((regions ?? []).map((r) => [r.id, r]));
    const out: Entry[] = [];
    for (const s of spots ?? []) {
      const country = regionById.get(s.regionId ?? "")?.country ?? null;
      out.push({
        key: `s:${s.id}`,
        kind: "spot",
        label: s.name,
        // `region` already reads "Region, Land" in the catalogue.
        sub: s.region || country || "",
        selection: { label: s.name, kind: "spot", id: s.uuid ?? s.id },
      });
    }
    const countries = new Map<string, number>();
    for (const r of regions ?? []) {
      out.push({
        key: `r:${r.id}`,
        kind: "region",
        label: r.name,
        sub: r.country ? t("search.panel.regionSub", { country: r.country }) : t("search.panel.kindRegion"),
        selection: { label: r.name, kind: "region", id: r.id },
      });
      if (r.country) countries.set(r.country, (countries.get(r.country) ?? 0) + (r.spot_count ?? 0));
    }
    for (const [country, count] of countries) {
      out.push({
        key: `c:${country}`,
        kind: "country",
        label: country,
        sub: t("search.panel.countrySub", { count }),
        selection: null,
      });
    }
    return out;
  }, [spots, regions]);

  const q = text.trim();
  const suggestions = useMemo(() => {
    if (!q) {
      const recent = getRecent()
        .map((r) => entries.find((e) => e.label === r.label))
        .filter((e): e is Entry => Boolean(e));
      return recent.length ? recent : entries.filter((e) => e.kind === "region").slice(0, 8);
    }
    const nq = norm(q);
    return rankNameMatches(entries, nq, (e) => norm(e.label))
      .filter((e) => {
        const n = norm(e.label);
        return n.startsWith(nq) || n.split(/[\s\-–—/(),]+/).some((w) => w.startsWith(nq));
      })
      .sort((a, b) => {
        const ra = norm(a.label) === nq ? 0 : 1;
        const rb = norm(b.label) === nq ? 0 : 1;
        return ra - rb || KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
      });
  }, [q, entries]);
  const examples = useMemo(() => {
    const recent = getRecent().map((r) => r.label);
    const regionNames = (regions ?? [])
      .slice()
      .sort((a, b) => (b.spot_count ?? 0) - (a.spot_count ?? 0))
      .map((r) => r.name);
    return [...new Set([...recent, ...regionNames])].slice(0, 6);
  }, [regions]);

  const exact = suggestions.some((e) => norm(e.label) === norm(q));
  const showFree = Boolean(q) && !exact;
  const shown = suggestions.slice(0, rows);

  // Only as many rows as fit: the panel never scrolls for its own list.
  useEffect(() => setRows(8), [q, listOn]);
  useLayoutEffect(() => {
    const scroller = wrapRef.current?.parentElement;
    if (!scroller || !listOn) return;
    if (rows > 3 && scroller.scrollHeight > scroller.clientHeight + 1) setRows((n) => n - 1);
  }, [rows, listOn, shown.length, showFree]);

  const choose = (entry: Entry) => {
    addRecent({
      label: entry.label,
      kind: entry.kind === "country" ? "text" : entry.kind,
      id: entry.selection?.id,
    });
    onDone(entry.selection, entry.label);
  };
  const submitFree = () => {
    if (!q) return;
    const hit = suggestions.find((e) => norm(e.label) === norm(q));
    if (hit) {
      choose(hit);
      return;
    }
    addRecent({ label: q, kind: "text" });
    onDone(null, q);
  };

  const total = shown.length + (showFree ? 1 : 0);
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setListOn(true);
      setActive((a) => Math.min(a + 1, total - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && active < shown.length) choose(shown[active]);
      else submitFree();
    }
  };

  const optionId = (i: number) => `search-panel-opt-${i}`;
  return (
    <div ref={wrapRef} className="px-3 py-3 sm:px-5 sm:py-4">
      <form
        className="flex h-10 items-center gap-2.5 rounded-card border border-line bg-surface pl-3.5 pr-1"
        onSubmit={(e) => {
          e.preventDefault();
          submitFree();
        }}
        role="search"
      >
        <SearchIcon aria-hidden className="shrink-0 text-ui text-muted" />
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setListOn(true);
            setActive(-1);
          }}
          onFocus={() => setListOn(true)}
          onKeyDown={onKeyDown}
          placeholder={t("search.panel.fieldLabel")}
          aria-label={t("search.panel.fieldLabel")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listOn}
          aria-controls="search-panel-list"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          enterKeyHint="search"
          className="search-plain min-w-0 flex-1 border-0 bg-transparent text-ui text-ink outline-none placeholder:text-muted focus:outline-none focus:ring-0"
        />
        <button
          type="submit"
          className="h-8 shrink-0 rounded-card bg-ink px-3 text-caption font-medium text-surface transition-opacity hover:opacity-90"
        >
          {t("search.searchVerb")}
        </button>
      </form>

      {!listOn && examples.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="w-full text-caption font-medium uppercase tracking-caps text-muted">{t("search.panel.examples")}</span>
          {examples.map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setText(label);
                setListOn(true);
                inputRef.current?.focus();
              }}
              className="min-h-8 rounded-card border border-line bg-surface px-3 text-caption font-medium text-ink transition-colors hover:border-muted"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {listOn && (
        <ul id="search-panel-list" role="listbox" aria-label={t("search.panel.suggestions")} className="mt-2">
          <li aria-hidden="true" className="px-1 py-1.5 text-caption font-medium uppercase tracking-caps text-muted">
            {q ? t("search.panel.suggestions") : t("search.panel.popular")}
          </li>
          {shown.map((entry, i) => (
            <li key={entry.key}>
              <button
                id={optionId(i)}
                type="button"
                role="option"
                aria-selected={i === active}
                onClick={() => choose(entry)}
                className={`flex min-h-12 w-full items-center gap-3 rounded-card px-2 py-1 text-left transition-colors hover:bg-tile ${i === active ? "bg-tile" : ""}`}
              >
                <KindIcon kind={entry.kind} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui font-medium text-ink"><Highlight label={entry.label} q={q} /></span>
                  {entry.sub && <span className="block truncate text-caption text-muted">{entry.sub}</span>}
                </span>
                <span className="shrink-0 text-caption text-muted">
                  {entry.kind === "spot" ? t("search.panel.kindSpot") : entry.kind === "region" ? t("search.panel.kindRegion") : t("search.panel.kindCountry")}
                </span>
              </button>
            </li>
          ))}
          {showFree && (
            <li>
              <button
                id={optionId(shown.length)}
                type="button"
                role="option"
                aria-selected={active === shown.length}
                onClick={submitFree}
                className={`flex min-h-12 w-full items-center gap-3 rounded-card px-2 py-1 text-left transition-colors hover:bg-tile ${active === shown.length ? "bg-tile" : ""}`}
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-card bg-band text-ink-soft"><SearchIcon className="text-body" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ui font-medium text-ink">{t("search.panel.searchFree", { q })}</span>
                  <span className="block truncate text-caption text-muted">{t("search.panel.searchFreeSub")}</span>
                </span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function Highlight({ label, q }: { label: string; q: string }) {
  const nq = norm(q);
  if (!nq) return <>{label}</>;
  const n = norm(label);
  let at = n.startsWith(nq) ? 0 : -1;
  if (at < 0) {
    const m = n.search(new RegExp(`[\\s\\-–—/(),]${nq.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    if (m >= 0) at = m + 1;
  }
  if (at < 0) return <>{label}</>;
  return (
    <>
      {label.slice(0, at)}
      <b className="font-bold">{label.slice(at, at + q.length)}</b>
      {label.slice(at + q.length)}
    </>
  );
}

function KindIcon({ kind }: { kind: Entry["kind"] }) {
  const paths: Record<Entry["kind"], ReactNode> = {
    spot: (
      <>
        <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10z" />
        <circle cx="12" cy="11" r="2.2" />
      </>
    ),
    region: <path d="M2 16c3 0 3-2 6-2s3 2 6 2 3-2 6-2 2 1 2 1M2 11c3 0 3-2 6-2s3 2 6 2 3-2 6-2" />,
    country: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  };
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-card bg-band text-ink-soft">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {paths[kind]}
      </svg>
    </span>
  );
}

// --- Entdecken ----------------------------------------------------------------

function Pick({
  on,
  disabled,
  onClick,
  children,
  className = "",
  check = true,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
  /** The ✓ before a chosen label; months leave it out (two-line labels). */
  check?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex min-h-[2.125rem] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-card px-3 text-ui font-medium transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-40 ${
        on ? "bg-teal text-white" : "bg-band text-ink-soft enabled:hover:text-ink"
      } ${className}`}
    >
      {on && check && <span aria-hidden="true" className="font-bold">✓</span>}
      {children}
    </button>
  );
}

function Group({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="mt-3 first:mt-0">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-caption font-medium uppercase tracking-caps text-muted">{label}</span>
        {hint && <span className="text-caption text-muted">{hint}</span>}
      </div>
      <div className="discover-chips mt-1.5 flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

function DiscoverForm({
  phone,
  initial,
  onSubmit,
}: {
  phone: boolean;
  initial: DiscoverValue;
  onSubmit: (v: DiscoverValue) => void;
}) {
  const [v, setV] = useState<DiscoverValue>(initial);
  const [acc, setAcc] = useState<"when" | "what">("when");
  const set = (next: Partial<DiscoverValue>) => setV((cur) => pruneDisciplines({ ...cur, ...next }));

  const discOpts = disciplineOptions(v.sports);
  const discOff = discOpts.length === 0;
  const discShown = discOff ? (DISCOVER_DISCIPLINES.kitesurf ?? []).map((d) => `kitesurf:${d}`) : discOpts;
  // Two sports may share a discipline name (Foil, Wave): one chip per name.
  const discChips = discShown.reduce<{ name: string; keys: string[] }[]>((acc2, key) => {
    const name = key.split(":")[1];
    const hit = acc2.find((x) => x.name === name);
    if (hit) hit.keys.push(key);
    else acc2.push({ name, keys: [key] });
    return acc2;
  }, []);
  const discHint = !v.sports.length
    ? t("search.panel.discOff")
    : discOff
      ? t("search.panel.discNone", { sports: v.sports.map(sportLabel).join(t("search.panel.and")) })
      : undefined;

  const months = nextTwelveMonths();
  const flexHint = v.months.length && v.stay
    ? v.stay === "we"
      ? t("search.panel.stayHintWe", { months: monthsLabel(v.months) })
      : t("search.panel.stayHint", { stay: stayLabel(v.stay), months: monthsLabel(v.months) })
    : v.months.length
      ? t("search.panel.noStayHint")
      : t("search.panel.monthsHint");

  const sum = [whenSummary(v), whatSummary(v)].filter(Boolean).join(" · ");
  const collapsed = (box: "when" | "what") => phone && acc !== box;

  const boxHead = (box: "when" | "what", title: string, summary: string, extra?: ReactNode) => (
    <div className={`flex min-h-[2.125rem] items-center gap-3 ${collapsed(box) ? "" : "mb-2"}`}>
      <h3 className="min-w-0 flex-1 text-body font-semibold text-ink">
        {phone ? (
          <button
            type="button"
            aria-expanded={!collapsed(box)}
            onClick={() => setAcc(box)}
            className="flex min-h-11 w-full items-center gap-3 text-left"
          >
            <span>{title}</span>
            {collapsed(box) && (
              <>
                <span className="ml-auto min-w-0 truncate text-ui font-medium text-ink-soft">{summary}</span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="shrink-0 text-muted"><path d="m6 9 6 6 6-6" /></svg>
              </>
            )}
          </button>
        ) : (
          title
        )}
      </h3>
      {!collapsed(box) && extra}
    </div>
  );

  return (
    <div className="flex min-h-full flex-col p-3 sm:px-5 sm:py-4">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] sm:gap-4">
        <section aria-label={t("search.panel.when")} className={`min-w-0 rounded-card bg-surface ${collapsed("when") ? "px-3.5 py-0.5" : "p-3.5 sm:p-4"}`}>
          {boxHead(
            "when",
            t("search.panel.when"),
            whenSummary(v) || t("search.panel.anytime"),
            <Segmented
              label={t("search.panel.calKind")}
              value={v.cal}
              onChange={(cal) => set({ cal })}
              options={[
                { id: "exact", label: t("search.panel.exact") },
                { id: "flex", label: t("search.panel.flexible") },
              ]}
            />,
          )}
          {!collapsed("when") && (v.cal === "flex" ? (
            <>
              <div className="grid grid-cols-6 gap-1.5">
                {months.map(({ month, year }) => (
                  <Pick
                    key={month}
                    on={v.months.includes(month)}
                    check={false}
                    onClick={() => set({ months: toggle(v.months, month) })}
                    className="px-0"
                  >
                    <span title={String(year)}>{monthShort(month)}</span>
                  </Pick>
                ))}
              </div>
              <div className="mt-3">
                <span className="text-caption font-medium uppercase tracking-caps text-muted">{t("search.panel.howLong")}</span>
                <div className="discover-chips mt-1.5 flex flex-wrap gap-1.5">
                  {DISCOVER_STAYS.map((stay) => (
                    <Pick key={stay} on={v.stay === stay} onClick={() => set({ stay: v.stay === stay ? null : (stay as DiscoverStay) })}>
                      {stayLabel(stay)}
                    </Pick>
                  ))}
                </div>
              </div>
              <p className="mt-2 text-caption text-muted">{flexHint}</p>
            </>
          ) : (
            <MiniCalendar from={v.from} to={v.to} onChange={(f, tt) => set({ from: f, to: tt })} />
          ))}
        </section>

        <section aria-label={t("search.panel.what")} className={`min-w-0 rounded-card bg-surface ${collapsed("what") ? "px-3.5 py-0.5" : "p-3.5 sm:p-4"}`}>
          {boxHead("what", t("search.panel.what"), whatSummary(v) || t("search.panel.allSports"))}
          {!collapsed("what") && (
            <>
              <Group label={t("search.panel.sport")}>
                {DISCOVER_SPORTS.map((sport) => (
                  <Pick key={sport} on={v.sports.includes(sport)} onClick={() => set({ sports: toggle(v.sports, sport) })}>
                    {sportLabel(sport)}
                  </Pick>
                ))}
              </Group>
              <Group label={t("search.panel.discipline")} hint={discHint}>
                {discChips.map(({ name, keys }) => {
                  const on = !discOff && keys.every((k) => v.disciplines.includes(k));
                  return (
                    <Pick
                      key={name}
                      on={on}
                      disabled={discOff}
                      onClick={() =>
                        set({
                          disciplines: on
                            ? v.disciplines.filter((d) => !keys.includes(d))
                            : [...new Set([...v.disciplines, ...keys])],
                        })
                      }
                    >
                      {discLabel(name)}
                    </Pick>
                  );
                })}
              </Group>
              <Group label={t("search.panel.level")}>
                {DISCOVER_LEVELS.map((level) => (
                  <Pick key={level} on={v.levels.includes(level)} onClick={() => set({ levels: toggle(v.levels, level) })}>
                    {levelLabel(level)}
                  </Pick>
                ))}
              </Group>
              <Group label={t("search.panel.water")}>
                {DISCOVER_WATERS.map((water) => (
                  <Pick key={water} on={v.waters.includes(water)} onClick={() => set({ waters: toggle(v.waters, water) })}>
                    {waterLabel(water)}
                  </Pick>
                ))}
              </Group>
            </>
          )}
        </section>
      </div>

      <div className="mt-auto flex items-center gap-4 border-t border-line pt-3 sm:mt-auto">
        <span className="hidden min-w-0 flex-1 truncate text-ui text-ink-soft sm:block">{sum || t("search.panel.optional")}</span>
        <div className="flex flex-1 items-center justify-between gap-3 sm:flex-none">
          <button
            type="button"
            onClick={() => setV(EMPTY_DISCOVER)}
            className="min-h-10 px-1 text-ui font-medium text-ink underline decoration-line underline-offset-4"
          >
            {t("search.panel.reset")}
          </button>
          <button
            type="button"
            onClick={() => onSubmit(v)}
            className="min-h-10 rounded-card bg-ink px-4 text-ui font-medium text-surface transition-opacity hover:opacity-90"
          >
            {t("search.panel.go")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Compact one-month range picker for „Genau“: arrival, then departure. */
function MiniCalendar({
  from,
  to,
  onChange,
}: {
  from: string | null;
  to: string | null;
  onChange: (from: string | null, to: string | null) => void;
}) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [view, setView] = useState(() => {
    const base = parseIso(from) ?? today;
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const y = view.getFullYear();
  const m = view.getMonth();
  const startDow = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const fromD = parseIso(from);
  const toD = parseIso(to);
  const canPrev = view > new Date(today.getFullYear(), today.getMonth(), 1);
  const hint = !from
    ? t("search.panel.pickArrival")
    : !to
      ? t("search.panel.pickDeparture")
      : t("search.panel.daysPicked", { count: Math.round((toD!.getTime() - fromD!.getTime()) / 864e5) + 1 });

  const tap = (d: Date) => {
    if (!fromD || toD || d < fromD) onChange(ISO(d), null);
    else onChange(ISO(fromD), ISO(d));
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label={t("search.prevMonth")}
          disabled={!canPrev}
          onClick={() => setView(new Date(y, m - 1, 1))}
          className="grid h-8 w-8 place-items-center rounded-card text-ink hover:bg-band disabled:opacity-30"
        >
          ‹
        </button>
        <span className="text-ui font-medium text-ink">{monthNames()[m]} {y}</span>
        <button
          type="button"
          aria-label={t("search.nextMonth")}
          onClick={() => setView(new Date(y, m + 1, 1))}
          className="grid h-8 w-8 place-items-center rounded-card text-ink hover:bg-band"
        >
          ›
        </button>
      </div>
      <div className="mt-1 grid grid-cols-7 text-center">
        {weekdayShort().map((d) => (
          <span key={d} className="py-0.5 text-caption text-muted">{d}</span>
        ))}
        {Array.from({ length: startDow }, (_, i) => <span key={`e${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = new Date(y, m, i + 1);
          const past = d < today;
          const edge = (fromD && d.getTime() === fromD.getTime()) || (toD && d.getTime() === toD.getTime());
          const inside = fromD && toD && d > fromD && d < toD;
          return (
            <button
              key={i}
              type="button"
              disabled={past}
              aria-label={dayLabel(ISO(d))}
              aria-pressed={Boolean(edge || inside)}
              onClick={() => tap(d)}
              className={`h-8 text-ui ${
                edge
                  ? "rounded-card bg-teal text-white"
                  : inside
                    ? "discover-range text-ink"
                    : past
                      ? "text-line"
                      : "rounded-card text-ink hover:bg-band"
              }`}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-caption text-muted">{hint}</p>
    </div>
  );
}
