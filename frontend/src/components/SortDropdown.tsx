import { useEffect, useId, useRef, useState } from "react";
import { usePresence } from "../lib/usePresence";
import { SortIcon } from "../lib/icons";
import {
  LEVELS,
  WATER_CHARACTERS,
  STYLES,
  BOTTOM_TYPES,
  bottomTypeLabel,
  levelLabel,
  waterCharacterLabel,
  styleLabel,
} from "../lib/labels";
import {
  SORT_OPTIONS,
  activeFilterCount,
  emptyFilters,
  type FilterState,
  type SortKey,
} from "../lib/filters";
import { Chip } from "./ui";
import Radio from "./ui/Radio";
import { t } from "i18next";

/**
 * "Sortieren" button that opens a filter + sort panel. Filters by the three
 * category axes (level / water character / style) and sorts the list. Fully
 * keyboard-accessible: ESC closes and restores focus, click-outside closes,
 * and focus moves into the panel on open.
 */
export default function SortDropdown({
  value,
  onChange,
}: {
  value: FilterState;
  onChange: (next: FilterState) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Stays mounted through its 150ms close; drops in 6px on open (.swd-drop).
  const panel = usePresence(open, 150);
  const panelId = useId();

  const count = activeFilterCount(value);

  // Close on outside click / ESC; restore focus to the trigger on ESC.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node))
        setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Move focus into the panel when it opens.
  useEffect(() => {
    if (open && panel.mounted) panelRef.current?.querySelector<HTMLElement>("button, [tabindex]")?.focus();
  }, [open, panel.mounted]);

  const setLevel = (l: string) =>
    onChange({ ...value, level: value.level === l ? undefined : l });
  const setWater = (w: string) =>
    onChange({
      ...value,
      waterCharacter: value.waterCharacter === w ? undefined : w,
    });
  const toggleStyle = (s: string) =>
    onChange({
      ...value,
      styles: value.styles.includes(s)
        ? value.styles.filter((x) => x !== s)
        : [...value.styles, s],
    });
  const toggleBottom = (bottom: string) =>
    onChange({
      ...value,
      bottomTypes: (value.bottomTypes ?? []).includes(bottom)
        ? (value.bottomTypes ?? []).filter((x) => x !== bottom)
        : [...(value.bottomTypes ?? []), bottom],
    });
  const setSort = (sort: SortKey) => onChange({ ...value, sort });

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="-my-2 flex min-h-11 items-center gap-2 text-body text-ink transition-colors hover:text-accent"
      >
        <SortIcon className="text-lead" />
        {t("search.sortAndFilter")}
        {count > 0 && (
          <span className="grid h-5 min-w-5 place-items-center rounded-card bg-ink px-1.5 text-caption font-semibold text-white">
            {count}
          </span>
        )}
      </button>

      {panel.mounted && (
        <div
          ref={panelRef}
          data-shown={panel.shown}
          id={panelId}
          role="dialog"
          aria-label={t("search.sortAndFilterAria")}
          className="swd-drop absolute right-0 z-30 mt-3 w-[300px] rounded-card bg-surface p-5 ring-1 ring-line"
        >
          {/* Sortierung */}
          <fieldset>
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("search.sorting")}
            </legend>
            <div className="mt-2 space-y-1">
              {SORT_OPTIONS.map((o) => (
                <Radio key={o.key} name="sort" checked={value.sort === o.key} onChange={() => setSort(o.key)}>{o.label}</Radio>
              ))}
            </div>
          </fieldset>

          {/* Level */}
          <fieldset className="mt-4">
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("search.level")}
            </legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {LEVELS.map((l) => (
                <Chip key={l} active={value.level === l} onClick={() => setLevel(l)}>
                  {levelLabel(l)}
                </Chip>
              ))}
            </div>
          </fieldset>

          {/* Wasserart */}
          <fieldset className="mt-4">
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("search.waterType")}
            </legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {WATER_CHARACTERS.map((w) => (
                <Chip
                  key={w}
                  active={value.waterCharacter === w}
                  onClick={() => setWater(w)}
                >
                  {waterCharacterLabel(w)}
                </Chip>
              ))}
            </div>
          </fieldset>

          {/* Fahrstil (Mehrfachauswahl) */}
          <fieldset className="mt-4">
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("search.style")}
            </legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {STYLES.map((s) => (
                <Chip
                  key={s}
                  active={value.styles.includes(s)}
                  onClick={() => toggleStyle(s)}
                >
                  {styleLabel(s)}
                </Chip>
              ))}
            </div>
          </fieldset>

          <fieldset className="mt-4">
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("search.bottom")}
            </legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {BOTTOM_TYPES.map((bottom) => (
                <Chip
                  key={bottom}
                  active={(value.bottomTypes ?? []).includes(bottom)}
                  onClick={() => toggleBottom(bottom)}
                >
                  {bottomTypeLabel(bottom)}
                </Chip>
              ))}
            </div>
          </fieldset>

          <div className="mt-5 flex items-center justify-between">
            <button
              type="button"
              onClick={() => onChange(emptyFilters())}
              disabled={count === 0}
              className="text-ui font-medium text-ink underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
            >
              {t("search.reset")}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                triggerRef.current?.focus();
              }}
              className="min-h-11 px-3 py-1.5 text-ui font-semibold text-ink transition-opacity hover:underline hover:underline-offset-4 hover:opacity-70"
            >
              {t("search.done")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
