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
import { useNavigate } from "react-router-dom";
import { t } from "i18next";
import { CloseIcon, SearchIcon } from "../../lib/icons";
import { useRegions, useSpots } from "../../lib/hooks";
import { addRecent, getRecent } from "../../lib/recentSearches";
import {
  EMPTY_SEARCH,
  buildSearchParams,
  loadSearchDraft,
  rankNameMatches,
  saveSearchDraft,
  type WhereSelection,
} from "../../lib/searchSubmit";

/**
 * The site's one search: a single field for spot, region, country or place.
 * Example chips give way to live suggestions (word starts, accents ignored);
 * the list only ever shows as many rows as fit, so nothing scrolls. There are
 * no tabs and no "Entdecken" any more (removed 2026-12-20; a trip planner will
 * follow as its own tool).
 *
 * Phones: a full-screen sheet that slides up from the bottom of the screen,
 * with a close disc top right. Larger screens: the panel grows out of the
 * search bar it was opened from (keeps its top edge, widens and drops down)
 * to a fixed size, so typing never resizes it.
 */

const EASE = "cubic-bezier(.22,1,.36,1)";
const MORPH_MS = 460;
const DESKTOP_BODY_H = 420;
const CLOSE_ROW_H = 52;
const PHONE_QUERY = "(max-width: 639px)";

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

function targetRect(anchor: Rect | null, phone: boolean): Rect {
  // Phones: the whole screen; the sheet slides up into it.
  if (phone) return { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
  const vw = document.documentElement.clientWidth;
  const vh = visibleHeight();
  const width = Math.min(1040, vw - 32);
  const left = Math.round((vw - width) / 2);
  const startTop = anchor ? anchor.top : 120;
  const height = Math.min(DESKTOP_BODY_H, vh - 32);
  const top = Math.max(16, Math.min(startTop, vh - height - 16));
  return { top, left, width, height };
}

export default function SearchPanel({
  open,
  onClose,
  returnFocusRef,
  onResolve,
}: {
  open: boolean;
  onClose: () => void;
  /** The entry that opened the search: on larger screens the panel grows out
   *  of it, and focus returns to it when the panel closes. */
  returnFocusRef?: { current: HTMLElement | null };
  /** When set, a pick is handed back instead of opening the results page. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
}) {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>("closed");
  const [from, setFrom] = useState<Rect | null>(null);
  const [to, setTo] = useState<Rect>(() => ({ top: 0, left: 0, width: 0, height: 0 }));
  const [fromRadius, setFromRadius] = useState("14px");
  const [phone, setPhone] = useState(false);
  const [reduce, setReduce] = useState(false);
  const closeTimer = useRef<number | null>(null);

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
    setPhone(isPhone);
    setReduce(reduced);
    setFrom(anchor);
    setFromRadius(anchorEl ? getComputedStyle(anchorEl).borderRadius || "14px" : "14px");
    setTo(targetRect(anchor, isPhone));
    // Phones always slide in from below; larger screens grow from the entry.
    setPhase(!reduced && (isPhone || anchor) ? "from" : "open");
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
      if (anchor && !reduce && !phone) setFrom(anchor);
      const animated = !reduce && (phone || Boolean(anchor));
      setPhase("closing");
      closeTimer.current = window.setTimeout(
        () => {
          setPhase("closed");
          onClose();
          // After the entry is visible again (it hides while the panel is up):
          // two frames, so the parent's re-render has dropped `invisible`.
          if (restoreFocus) {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => returnFocusRef?.current?.focus({ preventScroll: true })),
            );
          }
        },
        animated ? MORPH_MS - 40 : 140,
      );
    },
    [phase, reduce, phone, onClose, returnFocusRef],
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
      setTo(targetRect(rectOf(returnFocusRef?.current), isPhone));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [phase, requestClose, returnFocusRef]);

  if (phase === "closed") return null;

  const away = phase === "from" || phase === "closing";
  let panelStyle: CSSProperties;
  if (phone) {
    // Slide up from the bottom edge, and back down on close.
    panelStyle = {
      top: 0,
      left: 0,
      width: to.width,
      height: to.height,
      borderRadius: 0,
      transform: away && !reduce ? "translateY(100%)" : "translateY(0)",
      transition: reduce ? "opacity 140ms linear" : `transform ${MORPH_MS}ms ${EASE}`,
      opacity: reduce ? (phase === "open" ? 1 : 0) : 1,
    };
  } else {
    const atAnchor = away && from && !reduce;
    const rect = atAnchor && from ? from : to;
    const moving = !reduce && Boolean(from);
    panelStyle = {
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      borderRadius: atAnchor ? fromRadius : "14px",
      transition: moving
        ? ["top", "left", "width", "height", "border-radius"].map((p) => `${p} ${MORPH_MS}ms ${EASE}`).join(",")
        : "opacity 140ms linear",
      opacity: reduce || !from ? (phase === "open" ? 1 : 0) : 1,
    };
  }
  const contentShown = phase === "open";
  // The phone sheet carries its content along as it slides; the desktop
  // morph fades it in once the panel has grown.
  const contentStyle: CSSProperties = phone
    ? { opacity: 1 }
    : {
        opacity: contentShown ? 1 : 0,
        transition: contentShown ? `opacity 200ms linear ${from && !reduce ? 200 : 0}ms` : "opacity 100ms linear",
      };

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
        className="absolute overflow-hidden bg-surface shadow-float"
        style={panelStyle}
      >
        <div
          className="absolute left-0 top-0 flex flex-col"
          style={{
            width: to.width,
            height: to.height,
            ...(phone ? { paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" } : null),
            ...contentStyle,
          }}
        >
          {phone && (
            <div className="flex shrink-0 items-center justify-end px-3" style={{ height: CLOSE_ROW_H }}>
              <CloseDisc onClose={() => requestClose()} />
            </div>
          )}
          <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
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
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function CloseDisc({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" onClick={onClose} aria-label={t("search.close")} className="back-glyph">
      <CloseIcon />
    </button>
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
          aria-label={t("search.searchVerb")}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-card text-ink transition-colors hover:bg-tile"
        >
          <SearchIcon aria-hidden className="text-body" />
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
