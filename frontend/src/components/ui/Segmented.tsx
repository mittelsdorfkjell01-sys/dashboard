import { useRef, type ReactNode } from "react";
import { useStretchIndicator } from "../../lib/useStretchIndicator";

export type SegmentedOption<T extends string> = { id: T; label: ReactNode; ariaLabel?: string; title?: string; disabled?: boolean };

/**
 * Atom: segmented control — one choice out of a few, switched in place (unit,
 * time window, view, Wind/Welle, map layers). A round band tray; the chosen
 * segment sits on a white floating pill and reads in ink. Since 2026-12-13
 * there is ONE size everywhere: the compact one (28px segments, the tap
 * target extended to 44px above and below). The 40px "md" size is gone, and
 * the map's layer menu uses this control too instead of its own pill.
 * (2026-11-25 to 2026-12-12: a 40px default plus `size="sm"`; before that a
 * 14px tray with the choice on an ink chip.)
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
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Accessible name of the group, e.g. "Windfenster". */
  label: string;
  className?: string;
}) {
  const trayRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  useStretchIndicator(trayRef, indicatorRef, value);

  return (
    <div
      ref={trayRef}
      role="group"
      aria-label={label}
      className={`no-scrollbar relative inline-flex max-w-full gap-0.5 rounded-card bg-band p-[3px] ${className}`}
    >
      <span
        ref={indicatorRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-[3px] rounded-[11px] bg-surface opacity-0 shadow-card ring-1 ring-line"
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
            disabled={option.disabled}
            onClick={() => onChange(option.id)}
            className={`relative grid min-h-7 min-w-8 shrink-0 place-items-center whitespace-nowrap rounded-[11px] px-3 text-caption font-medium transition-colors before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] disabled:cursor-not-allowed disabled:opacity-50 ${
              active ? "text-ink" : "text-muted enabled:hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
