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
import { getLenis } from "../../lib/lenis";
import { CloseIcon, SearchIcon } from "../../lib/icons";
import { useRegions, useSpots } from "../../lib/hooks";
import { addRecent, getRecent } from "../../lib/recentSearches";
import { searchExamples } from "../../lib/searchExamples";
import {
  EMPTY_SEARCH,
  buildSearchParams,
  loadSearchDraft,
  rankNameMatches,
  saveSearchDraft,
  type WhereSelection,
} from "../../lib/searchSubmit";

/**
 * The site's one search: a single field for spots, regions or places (a
 * country still matches; the hint no longer names it, 2026-12-24).
 * Example chips give way to live suggestions (word starts, accents ignored);
 * the list only ever shows as many rows as fit, so nothing scrolls. There are
 * no tabs and no "Entdecken" any more (removed 2026-12-20; a trip planner will
 * follow as its own tool).
 *
 * Opening morphs the panel out of the search entry it was opened from and
 * closing morphs it back into it (chosen 2026-12-20, "Öffnen 1 · Morph" /
 * "Schließen 1 · Morph zurück"). Phones: it grows to the whole screen, the
 * close disc beside the field. Larger screens: it keeps the entry's top edge,
 * widens and drops down to a fixed size, so typing never resizes it.
 *
 * Look "Dunkles Glas · C Kompakt" (2026-12-20): a frosted light panel,
 * one-line suggestions with a kind tag, small outlined example pills. Since
 * 2026-12-24 the field is the hero bar made slimmer: 44px, the same 12px
 * corners (`rounded-search`), bare lupe; the panel's corners are that plus
 * its 16px padding (28px), and the list's label, icons and text share the
 * field text's left edge. Phones keep 24px of air above the field.
 *
 * The panel always fits the part of the screen that is visible: its size
 * follows the visual viewport, so an on-screen keyboard or a short window
 * shrinks it instead of pushing its bottom off screen, and the suggestion list
 * then shows fewer rows (2026-12-24).
 */

const EASE = "cubic-bezier(.22,1,.36,1)";
const MORPH_MS = 460;
// The field's 12px (`rounded-search`) plus the panel's 16px padding.
const PANEL_RADIUS = "28px";
const DESKTOP_BODY_H = 420;
const PHONE_QUERY = "(max-width: 639px)";

type Rect = { top: number; left: number; width: number; height: number };
type Phase = "closed" | "from" | "open" | "closing";

function rectOf(el: HTMLElement | null | undefined): Rect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

/** The visible part of the layout viewport: smaller than the window while an
 *  on-screen keyboard is up, and offset when the browser scrolled for it. */
function visibleBox(): { top: number; height: number } {
  const vv = window.visualViewport;
  if (!vv) return { top: 0, height: window.innerHeight };
  return { top: Math.max(0, vv.offsetTop), height: Math.min(vv.height, window.innerHeight) };
}

function targetRect(anchor: Rect | null, phone: boolean): Rect {
  const visible = visibleBox();
  // Phones: the whole visible screen.
  if (phone) return { top: visible.top, left: 0, width: window.innerWidth, height: Math.round(visible.height) };
  const vw = document.documentElement.clientWidth;
  const width = Math.min(1040, vw - 32);
  const left = Math.round((vw - width) / 2);
  const startTop = anchor ? anchor.top : 120;
  const height = Math.max(0, Math.min(DESKTOP_BODY_H, visible.height - 32));
  const top = visible.top + Math.max(16, Math.min(startTop - visible.top, visible.height - height - 16));
  return { top: Math.round(top), left, width, height: Math.round(height) };
}

export default function SearchPanel({
  open,
  onClose,
  returnFocusRef,
  onResolve,
  initialText = "",
}: {
  open: boolean;
  onClose: () => void;
  /** The entry that opened the search: on larger screens the panel grows out
   *  of it, and focus returns to it when the panel closes. */
  returnFocusRef?: { current: HTMLElement | null };
  /** When set, a pick is handed back instead of opening the results page. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
  /** Opens with this term already in the field and its suggestions shown
   *  (a landing example pill). */
  initialText?: string;
}) {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<Phase>("closed");
  const [from, setFrom] = useState<Rect | null>(null);
  const [to, setTo] = useState<Rect>(() => ({ top: 0, left: 0, width: 0, height: 0 }));
  const [fromRadius, setFromRadius] = useState("14px");
  const [phone, setPhone] = useState(false);
  const [reduce, setReduce] = useState(false);
  // Only the open and close morphs animate the frame; a later resize (window,
  // on-screen keyboard) applies at once.
  const [morphing, setMorphing] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const morphTimer = useRef<number | null>(null);
  // The entry the panel grows out of is hidden by the panel itself, in the
  // same commit that first paints the panel over it: hiding it any earlier
  // (before the panel's chunk is in) left a blank moment on the first open.
  const hiddenAnchor = useRef<HTMLElement | null>(null);
  const showAnchor = useCallback(() => {
    const el = hiddenAnchor.current;
    if (el) el.style.visibility = "";
    hiddenAnchor.current = null;
  }, []);

  // --- open / close ---------------------------------------------------------
  useLayoutEffect(() => {
    if (!open) {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      showAnchor();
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
    // A pill's radius reads 9999px; cap it at half the entry's height so the
    // corners shrink smoothly during the morph instead of staying an oval.
    const radius = anchorEl ? parseFloat(getComputedStyle(anchorEl).borderRadius) || 14 : 14;
    setFromRadius(`${Math.min(radius, anchor ? anchor.height / 2 : radius)}px`);
    setTo(targetRect(anchor, isPhone));
    if (anchorEl) {
      anchorEl.style.visibility = "hidden";
      hiddenAnchor.current = anchorEl;
    }
    setMorphing(Boolean(anchor) && !reduced);
    if (morphTimer.current) window.clearTimeout(morphTimer.current);
    morphTimer.current = window.setTimeout(() => setMorphing(false), MORPH_MS + 80);
    setPhase(anchor && !reduced ? "from" : "open");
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
      const animated = !reduce && Boolean(anchor);
      if (morphTimer.current) window.clearTimeout(morphTimer.current);
      setMorphing(animated);
      setPhase("closing");
      closeTimer.current = window.setTimeout(
        () => {
          showAnchor();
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
    [phase, reduce, onClose, returnFocusRef, showAnchor],
  );

  useEffect(() => () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    if (morphTimer.current) window.clearTimeout(morphTimer.current);
    showAnchor();
  }, [showAnchor]);

  // Lock the page, Esc closes, the size follows the window. `overflow:
  // hidden` alone did not hold the page (2026-12-26): Lenis drives the wheel
  // through `scrollTo`, which overflow never stops, so the background still
  // scrolled under an open panel — wherever the page stood. Lenis pauses too,
  // and the scroll position is put back exactly on close.
  useEffect(() => {
    if (phase === "closed") return;
    const { body, documentElement } = document;
    const lenis = getLenis();
    const scrollY = window.scrollY;
    const previous = body.style.overflow;
    const previousHtml = documentElement.style.overflow;
    lenis?.stop();
    body.style.overflow = "hidden";
    documentElement.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestClose();
    };
    const onResize = () => {
      const isPhone = window.matchMedia(PHONE_QUERY).matches;
      setPhone(isPhone);
      setTo(targetRect(rectOf(returnFocusRef?.current), isPhone));
    };
    const vv = window.visualViewport;
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    vv?.addEventListener("resize", onResize);
    vv?.addEventListener("scroll", onResize);
    return () => {
      body.style.overflow = previous;
      documentElement.style.overflow = previousHtml;
      lenis?.start();
      if (lenis) lenis.scrollTo(scrollY, { immediate: true, force: true });
      else if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      vv?.removeEventListener("resize", onResize);
      vv?.removeEventListener("scroll", onResize);
    };
  }, [phase, requestClose, returnFocusRef]);

  if (phase === "closed") return null;

  const atAnchor = (phase === "from" || phase === "closing") && from && !reduce;
  const rect = atAnchor && from ? from : to;
  const moving = !reduce && Boolean(from);
  const animateFrame = moving && (morphing || phase !== "open");
  const panelStyle: CSSProperties = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    borderRadius: atAnchor ? fromRadius : phone ? "0px" : PANEL_RADIUS,
    transition: animateFrame
      ? ["top", "left", "width", "height", "border-radius"].map((p) => `${p} ${MORPH_MS}ms ${EASE}`).join(",")
      : moving
        ? "none"
        : "opacity 140ms linear",
    opacity: reduce || !from ? (phase === "open" ? 1 : 0) : 1,
  };
  const contentShown = phase === "open";
  // The content fades in once the panel has grown, and leaves first on close.
  const contentStyle: CSSProperties = {
    opacity: contentShown ? 1 : 0,
    transition: contentShown ? `opacity 200ms linear ${moving ? 200 : 0}ms` : "opacity 100ms linear",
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
        // The list inside scrolls natively; a stopped Lenis would otherwise
        // swallow its wheel.
        data-lenis-prevent
        className="search-glass-panel absolute overflow-hidden shadow-float"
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
          <div className="no-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <SpotSearch
              initialText={initialText}
              ready={contentShown}
              phone={phone}
              bodyHeight={to.height}
              trailing={phone ? <CloseDisc onClose={() => requestClose()} /> : null}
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
  initialText,
  ready,
  phone,
  bodyHeight,
  trailing,
  onDone,
}: {
  initialText: string;
  ready: boolean;
  phone: boolean;
  /** The panel's height: a resize re-counts the rows that fit. */
  bodyHeight: number;
  /** Beside the field: the close disc on phones. */
  trailing?: ReactNode;
  onDone: (selection: WhereSelection | null, text: string) => void;
}) {
  const [text, setText] = useState(initialText);
  const [listOn, setListOn] = useState(Boolean(initialText));
  const [active, setActive] = useState(-1);
  // Rows that fit, re-counted from 8 whenever the query, the list or the
  // panel's height changes. The reset happens while rendering: a reset in an
  // effect ran after the first shrink step and set it back to 8, and React
  // then skipped the re-measure, so a shorter panel kept too many rows.
  const fitKey = `${text.trim()}\u0000${listOn}\u0000${bodyHeight}`;
  const [fit, setFit] = useState({ key: fitKey, rows: 8 });
  if (fit.key !== fitKey) setFit({ key: fitKey, rows: 8 });
  const rows = fit.key === fitKey ? fit.rows : 8;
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
  const examples = useMemo(() => searchExamples(regions, 6), [regions]);

  const exact = suggestions.some((e) => norm(e.label) === norm(q));
  const showFree = Boolean(q) && !exact;
  const shown = suggestions.slice(0, rows);

  // Only as many rows as fit: the panel never scrolls for its own list.
  useLayoutEffect(() => {
    const scroller = wrapRef.current?.parentElement;
    if (!scroller || !listOn) return;
    if (rows > 3 && scroller.scrollHeight > scroller.clientHeight + 1) {
      setFit((current) => (current.key === fitKey ? { ...current, rows: current.rows - 1 } : current));
    }
  }, [rows, listOn, shown.length, showFree, fitKey]);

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
    <div ref={wrapRef} className="px-4 pb-4 pt-6 sm:pt-4">
      <div className="flex items-center gap-2">
        <form
          className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-search bg-tile pl-4 pr-1.5"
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
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink transition-opacity hover:opacity-70"
          >
            <SearchIcon aria-hidden className="text-body" />
          </button>
        </form>
        {trailing}
      </div>

      {!listOn && examples.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-1.5 px-4">
          <span className="w-full text-micro font-semibold uppercase tracking-caps text-muted">{t("search.panel.examples")}</span>
          {examples.map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setText(label);
                setListOn(true);
                inputRef.current?.focus();
              }}
              className="min-h-7 rounded-full border border-line bg-transparent px-3 text-micro font-medium text-ink transition-colors hover:border-muted"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {listOn && (
        <ul id="search-panel-list" role="listbox" aria-label={t("search.panel.suggestions")} className="mt-2">
          <li aria-hidden="true" className="px-4 pb-2 pt-3 text-micro font-semibold uppercase tracking-caps text-muted">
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
                className={`flex min-h-11 w-full items-center gap-3 rounded-search px-4 py-1 text-left transition-colors hover:bg-tile sm:min-h-9 ${i === active ? "bg-tile" : ""}`}
              >
                <KindIcon kind={entry.kind} />
                <span className="min-w-0 flex-1 truncate text-ui text-ink">
                  <Highlight label={entry.label} q={q} />
                  {entry.sub && <span className="text-muted"> · {entry.sub}</span>}
                </span>
                <span className="shrink-0 rounded-full border border-line px-[7px] text-micro text-muted">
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
                className={`flex min-h-11 w-full items-center gap-3 rounded-search px-4 py-1 text-left transition-colors hover:bg-tile sm:min-h-9 ${active === shown.length ? "bg-tile" : ""}`}
              >
                <span className="grid w-4 shrink-0 place-items-center text-ink-soft"><SearchIcon className="text-caption" /></span>
                {/* One line (2026-12-28): what the free search finds, without
                    repeating the typed words in front. */}
                <span className="min-w-0 flex-1 truncate text-ui text-ink">{t("search.panel.searchFree")}</span>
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
    <span className="grid w-4 shrink-0 place-items-center text-ink-soft">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {paths[kind]}
      </svg>
    </span>
  );
}
