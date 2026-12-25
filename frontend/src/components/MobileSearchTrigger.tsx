import { SearchIcon } from "../lib/icons";

/**
 * Collapsed mobile search entry: a single pill that sits in the hero and, on
 * tap, opens the full-screen search panel. No example pills on phones.
 * Shown only below `sm`; from `sm` the inline SearchBar dropdown takes over.
 */
export default function MobileSearchTrigger({
  onClick,
  label = "",
  compact = false,
  iconOnly = false,
}: {
  onClick: (trigger: HTMLButtonElement) => void;
  label?: string;
  /** Map header: a shorter, less tall capsule that fits a control row. */
  compact?: boolean;
  /** Wind map: the glyph alone, so the whole control row stays one slim line.
   *  `label` then becomes the accessible name instead of visible text. */
  iconOnly?: boolean;
}) {
  if (iconOnly) {
    return (
      <button
        type="button"
        aria-label={label}
        onClick={(event) => onClick(event.currentTarget)}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-card border border-line bg-surface text-ink shadow-card transition-transform active:scale-[0.97] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <SearchIcon className="text-ui" />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={(event) => onClick(event.currentTarget)}
      className={compact
        ? "flex min-h-11 w-full items-center justify-center gap-2.5 rounded-card border border-line bg-surface px-4 py-2.5 text-ink shadow-float transition-transform active:scale-[0.99] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        : "relative isolate flex h-[3.25rem] w-full items-center gap-3 rounded-search pl-5 pr-3 text-left transition-transform active:scale-[0.99] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"}
    >
      {compact ? (
        <>
          <SearchIcon className="shrink-0 text-body" />
          <span data-fold-label className="text-ui font-medium">{label}</span>
        </>
      ) : (
        // The hero entry is the search panel folded shut (2026-12-21): label
        // left, the bare lupe in the bar's ink on the right. Since 2026-12-24
        // 52px tall with 12px corners, like the desktop bar. The glass is its
        // own layer, so the landing's scroll morph into the header lupe
        // (lib/searchMorph) can fade it away under the lupe.
        <>
          <span aria-hidden data-morph-chrome className="hero-glass pointer-events-none absolute inset-0 -z-10 rounded-[inherit]" />
          <span data-fold-label className="hero-glass-hint flex-1 truncate text-body">{label}</span>
          <span className="hero-glass-lupe grid h-9 w-9 shrink-0 place-items-center">
            <SearchIcon className="text-lead" />
          </span>
        </>
      )}
    </button>
  );
}
