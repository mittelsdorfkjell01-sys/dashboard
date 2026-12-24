import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRightIcon } from "../lib/icons";

export type LandingSort = "recommended" | "az";

const ORDER: LandingSort[] = ["recommended", "az"];

/**
 * The landing's sort control beside the filter icon (variant E "Ausrollen",
 * chosen 2026-12-24; until then "Reihenfolge" sat inside the filter dialog).
 * Closed it is one small word with a chevron. A tap rolls it out sideways
 * into both choices, the active one underlined; picking one, a tap outside or
 * Esc rolls it back in. No box, no shadow.
 */
export default function LandingSortControl({
  value,
  onChange,
}: {
  value: LandingSort;
  onChange: (next: LandingSort) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Focus follows the control: onto the active choice when it rolls out, back
  // onto the word when it rolls in from the keyboard or a pick.
  const returnFocus = useRef(false);
  const label = (sort: LandingSort) => t(sort === "az" ? "landingSort.az" : "landingSort.recommended");

  useEffect(() => {
    if (!open) {
      if (returnFocus.current) triggerRef.current?.focus();
      returnFocus.current = false;
      return;
    }
    rootRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      returnFocus.current = true;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="flex items-center">
      {open ? (
        <div role="group" aria-label={t("landingSort.label")} className="swd-sort-roll flex items-center">
          {ORDER.map((sort) => {
            const active = sort === value;
            return (
              <button
                key={sort}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  returnFocus.current = true;
                  if (!active) onChange(sort);
                  setOpen(false);
                }}
                className={`min-h-11 whitespace-nowrap px-1.5 text-ui font-medium transition-colors sm:px-2 duration-fast ${
                  active
                    ? "text-ink underline decoration-[1.5px] underline-offset-[7px]"
                    : "text-muted hover:text-ink"
                }`}
              >
                {label(sort)}
              </button>
            );
          })}
        </div>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={false}
          aria-label={t("landingSort.change", { current: label(value) })}
          onClick={() => setOpen(true)}
          className="flex min-h-11 items-center gap-1 whitespace-nowrap px-1.5 text-ui font-medium text-muted sm:px-2 transition-colors duration-fast hover:text-ink"
        >
          {label(value)}
          <ChevronRightIcon aria-hidden className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
