import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import LazySearchPanel, { preloadSearchPanel } from "../components/search/LazySearchPanel";
import { SearchIcon } from "../lib/icons";
import type { WhereSelection } from "../lib/searchSubmit";

/** The house easing (DESIGN.md, Motion). */
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
/** "Zur Mitte, dann auf" (variant 5, chosen 2026-12-26). */
const MORPH_MS = 640;
/** Share of the morph spent rolling, still a disc, to the middle. */
const ROLL = 0.46;
/** The label comes in over the last part of the opening. */
const LABEL_FROM = 0.7;
/** Gap the open field keeps to the back disc and to its own mirror place. */
const CLEARANCE = 44 + 8;

/**
 * The map's search (2026-12-26): folded it is a disc on the right that mirrors
 * the back disc on the left — same size, same row, same edge distance, same
 * neutral disc. A tap rolls it, still a disc, to the middle of the row and
 * opens it there into the slim field (variant 5 "Zur Mitte, dann auf"); the
 * search panel then grows out of that field as everywhere else, and closing
 * plays the same way back. Before, the folded field sat in the middle all the
 * time (components/Header, 2026-12-25).
 *
 * The motion runs on the button itself (Web Animations), so it stays one
 * real, focusable control throughout; under reduced motion it jumps.
 */
export default function MapSearch({
  onResolve,
}: {
  /** A pick is handed back: the map flies to it instead of opening results. */
  onResolve?: (selection: WhereSelection | null, text: string) => void;
}) {
  const { t } = useTranslation();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const chromeRef = useRef<HTMLSpanElement | null>(null);
  const running = useRef<Animation[]>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [unfolded, setUnfolded] = useState(false);

  useEffect(() => () => running.current.forEach((animation) => animation.cancel()), []);

  const morph = (opening: boolean): Promise<void> => {
    const row = rowRef.current, button = buttonRef.current;
    if (!row || !button || typeof button.animate !== "function") return Promise.resolve();
    const width = row.clientWidth;
    const wanted = parseFloat(getComputedStyle(row).getPropertyValue("--pm-search-w")) || 220;
    const field = Math.max(44, Math.min(wanted, width - 2 * CLEARANCE));
    const middle = width / 2 - 22;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const options: KeyframeAnimationOptions = { duration: still ? 1 : MORPH_MS, easing: "linear", fill: "forwards", direction: opening ? "normal" : "reverse" };
    running.current.forEach((animation) => animation.cancel());
    running.current = [
      button.animate([
        { right: "0px", width: "44px", easing: EASE },
        { right: `${middle}px`, width: "44px", offset: ROLL, easing: EASE },
        { right: `${(width - field) / 2}px`, width: `${field}px` },
      ], options),
    ];
    // The visible disc is 36px inside the 44px target, like the back disc's;
    // opened, the field fills the whole 44px row with the search's 12px corners.
    if (chromeRef.current) running.current.push(chromeRef.current.animate([
      { inset: "4px", borderRadius: "18px", easing: EASE },
      { inset: "4px", borderRadius: "18px", offset: ROLL, easing: EASE },
      { inset: "0px", borderRadius: "12px" },
    ], options));
    if (labelRef.current) running.current.push(labelRef.current.animate([{ opacity: 0 }, { opacity: 0, offset: LABEL_FROM }, { opacity: 1 }], options));
    return running.current[0].finished.then(() => undefined, () => undefined);
  };

  const warm = () => void preloadSearchPanel().catch(() => undefined);
  const show = async () => {
    if (open || unfolded) return;
    warm();
    setUnfolded(true);
    await morph(true);
    setLoaded(true);
    setOpen(true);
  };
  const closed = () => {
    setOpen(false);
    void morph(false).then(() => {
      running.current.forEach((animation) => animation.cancel());
      running.current = [];
      setUnfolded(false);
    });
  };

  return (
    <div ref={rowRef} className="swd-pm-search">
      <button
        ref={buttonRef}
        type="button"
        className="swd-pm-search-disc"
        aria-label={t("search.searchNow")}
        aria-expanded={open}
        onClick={() => void show()}
        onPointerEnter={warm}
        onFocus={warm}
      >
        <span ref={chromeRef} aria-hidden className="swd-pm-search-chrome" />
        <span ref={labelRef} aria-hidden className="swd-pm-search-label">{t("search.searchNow")}</span>
        <span aria-hidden className="swd-pm-search-lupe"><SearchIcon /></span>
      </button>
      {loaded && (
        <LazySearchPanel open={open} onClose={closed} returnFocusRef={buttonRef} onResolve={onResolve} />
      )}
    </div>
  );
}
