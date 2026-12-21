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
        : "hero-glass flex h-12 w-full items-center gap-2.5 rounded-full py-1.5 pl-5 pr-1.5 text-left transition-transform active:scale-[0.99] focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"}
    >
      {compact ? (
        <>
          <SearchIcon className="shrink-0 text-body" />
          <span data-fold-label className="text-ui font-medium">{label}</span>
        </>
      ) : (
        // The hero entry is the search panel folded shut (2026-12-21): label
        // left, the lupe in the panel's light disc on the right.
        <>
          <span data-fold-label className="flex-1 truncate text-ui font-medium">{label}</span>
          <span className="hero-glass-disc grid h-9 w-9 shrink-0 place-items-center rounded-full">
            <SearchIcon className="text-ui" />
          </span>
        </>
      )}
    </button>
  );
}
