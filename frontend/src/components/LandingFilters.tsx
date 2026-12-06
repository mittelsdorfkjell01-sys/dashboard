import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloseIcon, FilterIcon } from "../lib/icons";
import { LEVELS, SPORTS, levelLabel, sportLabel } from "../lib/labels";
import Chip from "./ui/Chip";
import Checkbox from "./ui/Checkbox";
import Modal from "./ui/Modal";
import Segmented from "./ui/Segmented";

export type LandingSort = "recommended" | "az";

interface LandingFiltersProps {
  sort: LandingSort;
  onSort: (next: LandingSort) => void;
  sport: string;
  onSport: (next: string) => void;
  level: string;
  onLevel: (next: string) => void;
  /** Spots the current selection yields, or null while that is still loading /
   *  unknown — the confirm button then reads "Fertig" instead of a count. */
  resultCount: number | null;
  showPersonalization: boolean;
  ignorePersonalization: boolean;
  onIgnorePersonalization: (next: boolean) => void;
  onReset: () => void;
}

/**
 * Icon-only "Filter" control that opens the landing's sort + filter dialog:
 * Reihenfolge (Empfohlen / A–Z), then Sportart, then Level, plus the signed-in
 * personalisation toggle. "Land" was dropped on 2026-12-04 (owner decision).
 *
 * One surface on every viewport: a dialog centred in the visible screen,
 * whatever the scroll position (variant "Segment + Chips", 2026-12-04). Since
 * 2026-12-06 it grows out of the filter icon into the centre, over the icon,
 * and shrinks back into it (Modal motion="origin"; 2026-12-04 to 12-05 a
 * plain fade). It rides on the shared Modal chassis, so focus trap,
 * Esc, scrim click, scroll lock, inert background and focus return to the
 * trigger come from there. Rendering one surface also keeps clear of the
 * portal outside-click trap the old dropdown + sheet pair had to avoid.
 */
export default function LandingFilters(props: LandingFiltersProps) {
  const { t } = useTranslation();
  const { sort, onSort, sport, onSport, level, onLevel, resultCount, onReset } = props;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // Badge counts the active filters (sport / level) plus a non-default sort —
  // the personalisation toggle is a mode, not a filter, so it is left out.
  const count = (sport ? 1 : 0) + (level ? 1 : 0) + (sort !== "recommended" ? 1 : 0);
  const close = () => setOpen(false);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("landingFilters.open")}
        onClick={() => setOpen(true)}
        className="relative flex h-11 w-11 items-center justify-center rounded-full text-ink transition-colors hover:text-accent"
      >
        <FilterIcon className="text-title" />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-ink px-1.5 text-caption font-semibold text-page">
            {count}
          </span>
        )}
      </button>

      <Modal
        open={open}
        onClose={close}
        labelledBy={titleId}
        motion="origin"
        origin={triggerRef}
        cardClassName="flex max-h-[min(85svh,40rem)] max-w-sm flex-col rounded-card bg-surface"
      >
        <div className="flex items-center justify-between gap-3 px-5 pb-1 pt-4">
          <h2 id={titleId} className="text-body font-semibold text-ink">
            {t("landingFilters.title")}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label={t("landingFilters.close")}
            className="back-glyph -mr-1.5 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink"
          >
            <CloseIcon className="text-body" />
          </button>
        </div>

        <div
          data-lenis-prevent
          className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-2 pt-3"
          style={{ overscrollBehaviorY: "contain" }}
        >
          <fieldset>
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("landingFilters.order")}
            </legend>
            <Segmented<LandingSort>
              className="mt-2 w-full [&>button]:flex-1"
              label={t("landingFilters.order")}
              value={sort}
              onChange={onSort}
              options={[
                { id: "recommended", label: t("landingFilters.recommended") },
                { id: "az", label: t("landingFilters.az") },
              ]}
            />
          </fieldset>

          <fieldset>
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("landingFilters.sport")}
            </legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Chip active={sport === ""} onClick={() => onSport("")}>
                {t("landingFilters.all")}
              </Chip>
              {SPORTS.map((s) => (
                <Chip key={s} active={sport === s} onClick={() => onSport(s)}>
                  {sportLabel(s)}
                </Chip>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-caption font-semibold uppercase tracking-wide text-muted">
              {t("landingFilters.level")}
            </legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Chip active={level === ""} onClick={() => onLevel("")}>
                {t("landingFilters.all")}
              </Chip>
              {LEVELS.map((l) => (
                <Chip key={l} active={level === l} onClick={() => onLevel(l)}>
                  {levelLabel(l)}
                </Chip>
              ))}
            </div>
          </fieldset>

          {props.showPersonalization && (
            <Checkbox
              layout="row"
              className="-mx-2"
              checked={props.ignorePersonalization}
              onChange={(e) => props.onIgnorePersonalization(e.target.checked)}
            >
              {t("landingFilters.ignorePersonalization")}
            </Checkbox>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-5 pb-4 pt-3">
          <button
            type="button"
            onClick={onReset}
            disabled={count === 0}
            className="min-h-11 text-ui font-medium text-ink underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
          >
            {t("landingFilters.reset")}
          </button>
          <button
            type="button"
            onClick={close}
            className="min-h-11 rounded-full border border-ink px-4 text-ui font-semibold text-ink transition-opacity hover:opacity-70"
          >
            {resultCount === null
              ? t("landingFilters.done")
              : t("landingFilters.showSpots", { count: resultCount })}
          </button>
        </div>
      </Modal>
    </>
  );
}
