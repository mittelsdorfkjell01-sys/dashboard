import { useRef, type ReactNode } from "react";
import { useStretchIndicator } from "../../lib/useStretchIndicator";

export type SegmentedOption<T extends string> = { id: T; label: ReactNode; ariaLabel?: string; title?: string };

/**
 * Atom: segmented control — one choice out of a few, switched in place (unit,
 * time window, view, Wind/Welle). Since 2026-11-25 the site's one toggle
 * design ("2 · Ganz rund"): a round band tray; the chosen segment sits on a
 * white floating pill and reads in ink. Each segment is a 44px target.
 * (Until then a 14px tray with the choice on an ink chip.)
 *
 * Motion ("B · Dehnen"): the pill is one element that stretches over to the
 * pressed segment — leading edge first, trailing edge 70 ms later (see
 * useStretchIndicator).
 *
 * Semantics: a labelled group of toggle buttons (`aria-pressed`) — the
 * pattern screen readers announce clearly for an immediate-effect switch.
 */
export default function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className = "",
  size = "md",
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Accessible name of the group, e.g. "Windfenster". */
  label: string;
  className?: string;
  /** "sm": half-height segments (28px) for dense instrument headers; the
   *  tap target still extends to 44px above and below the segment. */
  size?: "md" | "sm";
}) {
  const small = size === "sm";
  const trayRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  useStretchIndicator(trayRef, indicatorRef, value);

  return (
    <div
      ref={trayRef}
      role="group"
      aria-label={label}
      className={`no-scrollbar relative inline-flex max-w-full gap-0.5 rounded-full bg-band p-[3px] ${small ? "" : "overflow-x-auto"} ${className}`}
    >
      <span
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-[3px] rounded-full bg-surface opacity-0 shadow-card ring-1 ring-line"
      />
      {options.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            aria-label={option.ariaLabel}
            title={option.title}
            onClick={() => onChange(option.id)}
            className={`relative shrink-0 whitespace-nowrap rounded-full font-medium transition-colors ${
              small
                ? "grid min-h-7 min-w-8 place-items-center px-3 text-caption before:absolute before:inset-x-0 before:-inset-y-2 before:content-['']"
                : "min-h-10 min-w-11 px-4 text-ui before:absolute before:inset-x-0 before:-inset-y-0.5 before:content-['']"
            } ${active ? "text-ink" : "text-muted hover:text-ink"}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
