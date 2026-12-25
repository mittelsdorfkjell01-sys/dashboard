import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import type { LandingFacets, LandingFilterSelection } from "../lib/api";
import { useLandingFacets } from "../lib/hooks";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, FilterIcon } from "../lib/icons";
import { LEVELS, SPORTS, levelLabel, sportLabel, styleLabel } from "../lib/labels";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import Modal from "./ui/Modal";
import { SwitchTrack } from "./ui/Switch";
import type { LandingSort } from "./LandingSort";

export type LandingFilterGroup = "sport" | "level" | "classification" | "style";
export type LandingFilterValues = Record<LandingFilterGroup, string>;

export const EMPTY_LANDING_FILTERS: LandingFilterValues = { sport: "", level: "", classification: "", style: "" };

const GROUPS: LandingFilterGroup[] = ["sport", "level", "classification", "style"];
const SORTS: LandingSort[] = ["recommended", "az"];
/** A step of the panel: a filter group, or the order (phones, 2026-12-26). */
type Step = LandingFilterGroup | "sort";
const OPTIONS: Record<LandingFilterGroup, readonly string[]> = {
  sport: SPORTS,
  level: LEVELS,
  classification: ["world_class", "worth_trip"],
  style: ["freeride", "freestyle", "big_air", "wave_riding"],
};

/** Past this drag (px) — or a quick flick — a released sheet closes. */
const SHEET_CLOSE_DISTANCE = 110;
const SHEET_CLOSE_VELOCITY = 0.6; // px per ms

/** The API's selection shape: only the groups that constrain something. */
export function landingSelection(values: LandingFilterValues): LandingFilterSelection {
  const selection: LandingFilterSelection = {};
  if (values.sport) selection.sport = values.sport;
  if (values.level) selection.level = values.level;
  if (values.classification) selection.classification = values.classification as LandingFilterSelection["classification"];
  if (values.style) selection.style = values.style as LandingFilterSelection["style"];
  return selection;
}

interface LandingFiltersProps {
  values: LandingFilterValues;
  onChange: (group: LandingFilterGroup, value: string) => void;
  /** Spots the current selection yields before the facet counts arrive, or
   *  null while unknown — the confirm button then reads "Fertig". */
  resultCount: number | null;
  showPersonalization: boolean;
  ignorePersonalization: boolean;
  onIgnorePersonalization: (next: boolean) => void;
  onReset: () => void;
  /** Phones (2026-12-26): the order moves in here, as the first row above
   *  Sportart, instead of rolling out beside the icon. */
  sort?: { value: LandingSort; onChange: (next: LandingSort) => void };
}

/**
 * Icon-only "Filter" control and its panel (redesigned 2026-12-24, variant
 * "Ebenen"): one quiet list — Sportart, Level, Einordnung, Stil — each row
 * with its current value. A row opens its options one level deeper, each
 * with the number of spots it would yield together with the other choices
 * (GET /spots/landing/facets); a pick returns to the list. The sort order is
 * not in here on wide screens (LandingSort sits beside the icon); on phones it
 * is the first row (`sort`), above Sportart, since 2026-12-26.
 *
 * Wide screens: a panel slides in from the right edge. Phones: a sheet rises
 * from the bottom and can be dragged back down by its top. One surface at a
 * time (useDesktopViewport), so no hidden variant keeps listeners — see the
 * portal outside-click trap. Focus trap, Esc, scrim, scroll lock, inert
 * background and focus return come from the shared Modal chassis.
 */
export default function LandingFilters(props: LandingFiltersProps) {
  const { t } = useTranslation();
  const { values, onChange, onReset } = props;
  const desktop = useDesktopViewport();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<{ group: Step | null; dir: "in" | "back" }>({ group: null, dir: "in" });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const selection = useMemo(() => landingSelection(values), [values]);
  const facetsState = useLandingFacets(open ? selection : null);
  // Keep the last counts on screen while the next selection's counts load,
  // so the numbers change in place instead of blinking out.
  const lastFacets = useRef<LandingFacets | null>(null);
  if (facetsState.data) lastFacets.current = facetsState.data;
  const facets = facetsState.data ?? lastFacets.current;

  const count = GROUPS.filter((group) => values[group]).length;
  const total = facetsState.data?.total ?? props.resultCount;

  const close = () => setOpen(false);
  const openPanel = () => {
    setStep({ group: null, dir: "in" });
    setOpen(true);
  };

  const optionLabel = (group: LandingFilterGroup, value: string): string => {
    if (!value) return t("landingFilters.all");
    if (group === "sport") return sportLabel(value);
    if (group === "level") return levelLabel(value);
    if (group === "classification")
      return value === "world_class"
        ? t("landingFilters.classifications.world_class")
        : t("landingFilters.classifications.worth_trip");
    return value === "wave_riding" ? t("landingFilters.styles.wave_riding") : styleLabel(value);
  };

  // Moving between the list and a group: focus lands on the first control of
  // the new step (the back row), and back on the group's row on return.
  const returnTo = useRef<Step | null>(null);
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (!list) return;
    if (step.group) {
      list.querySelector<HTMLElement>("[data-filter-back]")?.focus();
    } else if (returnTo.current) {
      list.querySelector<HTMLElement>(`[data-filter-row="${returnTo.current}"]`)?.focus();
      returnTo.current = null;
    }
    list.scrollTo?.({ top: 0 });
  }, [step, open]);

  const enter = (group: Step) => setStep({ group, dir: "in" });
  const sortLabel = (sort: LandingSort) => t(sort === "az" ? "landingSort.az" : "landingSort.recommended");
  const back = () => {
    returnTo.current = step.group;
    setStep({ group: null, dir: "back" });
  };

  // Drag the sheet down by its top: it follows the finger, and a release past
  // the threshold (or a flick) lets it slide the rest of the way out.
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const onDragStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (desktop || (event.target as HTMLElement).closest("button")) return;
    drag.current = { y: event.clientY, t: event.timeStamp, dy: 0 };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (sheetRef.current) sheetRef.current.style.transition = "none";
  };
  const onDragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    const sheet = sheetRef.current;
    if (!state || !sheet) return;
    state.dy = Math.max(0, event.clientY - state.y);
    sheet.style.transform = `translateY(${state.dy}px)`;
  };
  const onDragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    const sheet = sheetRef.current;
    drag.current = null;
    if (!state || !sheet) return;
    const velocity = state.dy / Math.max(1, event.timeStamp - state.t);
    sheet.style.transition = "";
    if (state.dy > SHEET_CLOSE_DISTANCE || (state.dy > 24 && velocity > SHEET_CLOSE_VELOCITY)) {
      // Slide on from where the finger let go; the sheet unmounts afterwards,
      // so the inline styles leave with it.
      sheet.style.transform = "translateY(100%)";
      close();
    } else {
      sheet.style.transform = "";
    }
  };

  const groupFacets = (group: LandingFilterGroup) => facets?.groups[group];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("landingFilters.open")}
        onClick={openPanel}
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
        motion={desktop ? "drawer" : "sheet"}
        dialogRef={sheetRef}
        cardClassName={
          desktop
            ? "fixed inset-y-0 right-0 flex w-[min(100vw,28rem)] flex-col bg-surface"
            : "fixed inset-x-0 bottom-0 flex max-h-[92svh] flex-col rounded-t-card bg-surface"
        }
      >
        <div
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          className={desktop ? "px-8 pb-1 pt-6" : "cursor-grab touch-none select-none px-5 pb-1 pt-2.5"}
        >
          {!desktop && <div aria-hidden className="mx-auto mb-2.5 h-[5px] w-10 rounded-full bg-line" />}
          <div className="flex items-center justify-between gap-3">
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
        </div>

        <div
          ref={listRef}
          data-lenis-prevent
          className={`min-h-0 flex-1 overflow-y-auto ${desktop ? "px-8" : "px-5"} pb-2 pt-2`}
          style={{ overscrollBehaviorY: "contain" }}
        >
          {step.group === null ? (
            <div key="list" data-dir={step.dir} className="swd-filter-step">
              {props.sort && (
                <button
                  type="button"
                  data-filter-row="sort"
                  onClick={() => enter("sort")}
                  className="flex min-h-[3.375rem] w-full items-center justify-between gap-3 text-left text-body text-ink"
                >
                  <span>{t("landingSort.label")}</span>
                  <span className="flex min-w-0 items-center gap-2.5 text-ui text-muted">
                    <span className="truncate">{sortLabel(props.sort.value)}</span>
                    <ChevronRightIcon aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted" />
                  </span>
                </button>
              )}
              {GROUPS.map((group) => {
                const value = values[group];
                return (
                  <button
                    key={group}
                    type="button"
                    data-filter-row={group}
                    onClick={() => enter(group)}
                    className="flex min-h-[3.375rem] w-full items-center justify-between gap-3 text-left text-body text-ink"
                  >
                    <span>{t(`landingFilters.${group}`)}</span>
                    <span className={`flex min-w-0 items-center gap-2.5 text-ui ${value ? "font-semibold text-accent" : "text-muted"}`}>
                      <span className="truncate">{optionLabel(group, value)}</span>
                      <ChevronRightIcon aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted" />
                    </span>
                  </button>
                );
              })}

              {props.showPersonalization && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={props.ignorePersonalization}
                  onClick={() => props.onIgnorePersonalization(!props.ignorePersonalization)}
                  className="mt-3 flex min-h-[3.375rem] w-full items-center justify-between gap-3 text-left text-body text-ink"
                >
                  <span>{t("landingFilters.ignorePersonalization")}</span>
                  <SwitchTrack checked={props.ignorePersonalization} />
                </button>
              )}
            </div>
          ) : step.group === "sort" && props.sort ? (
            <div key="sort" data-dir={step.dir} className="swd-filter-step">
              <button
                type="button"
                data-filter-back
                onClick={back}
                className="-ml-1 flex min-h-[3.375rem] items-center gap-2.5 pl-1 pr-2 text-body font-semibold text-ink"
              >
                <ChevronLeftIcon aria-hidden className="h-3.5 w-3.5" />
                <span className="sr-only">{t("landingFilters.back")}: </span>
                {t("landingSort.label")}
              </button>
              <div role="radiogroup" aria-label={t("landingSort.label")}>
                {SORTS.map((sort) => {
                  const active = props.sort?.value === sort;
                  return (
                    <button
                      key={sort}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        if (!active) props.sort?.onChange(sort);
                        back();
                      }}
                      className={`flex min-h-11 w-full items-center justify-between gap-3 text-left text-body ${active ? "font-semibold text-ink" : "text-ink"}`}
                    >
                      <span>{sortLabel(sort)}</span>
                      <CheckGlyph active={active} />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : step.group !== null && step.group !== "sort" ? (
            <div key={step.group} data-dir={step.dir} className="swd-filter-step">
              <button
                type="button"
                data-filter-back
                onClick={back}
                className="-ml-1 flex min-h-[3.375rem] items-center gap-2.5 pl-1 pr-2 text-body font-semibold text-ink"
              >
                <ChevronLeftIcon aria-hidden className="h-3.5 w-3.5" />
                <span className="sr-only">{t("landingFilters.back")}: </span>
                {t(`landingFilters.${step.group}`)}
              </button>
              <div role="radiogroup" aria-label={t(`landingFilters.${step.group}`)}>
                {["", ...OPTIONS[step.group]].map((option) => {
                  const group = step.group as LandingFilterGroup;
                  const active = values[group] === option;
                  const n = groupFacets(group)?.[option || "all"];
                  const empty = n === 0 && !active;
                  return (
                    <button
                      key={option || "all"}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={empty}
                      onClick={() => {
                        if (!active) onChange(group, option);
                        back();
                      }}
                      className={`flex min-h-11 w-full items-center justify-between gap-3 text-left text-body ${
                        active ? "font-semibold text-ink" : empty ? "cursor-default text-muted opacity-60" : "text-ink"
                      }`}
                    >
                      <span>{optionLabel(group, option)}</span>
                      <span className="flex items-center gap-3">
                        {n !== undefined && (
                          <span className="text-ui font-normal tabular-nums text-muted">{n}</span>
                        )}
                        <CheckGlyph active={active} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>

        <div className={`flex items-center justify-between gap-4 ${desktop ? "px-8 pb-7" : "px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"} pt-3`}>
          <button
            type="button"
            onClick={() => {
              onReset();
              setStep({ group: null, dir: "back" });
            }}
            disabled={count === 0}
            className="min-h-11 text-ui font-medium text-ink underline underline-offset-[3px] disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
          >
            {t("landingFilters.reset")}
          </button>
          <button
            type="button"
            onClick={close}
            className="min-h-12 rounded-full bg-teal px-6 text-ui font-semibold text-white transition-colors hover:bg-teal-hover"
          >
            {total === null || total === undefined
              ? t("landingFilters.done")
              : t("landingFilters.showSpots", { count: total })}
          </button>
        </div>
      </Modal>
    </>
  );
}

function CheckGlyph({ active }: { active: boolean }) {
  return (
    <svg
      aria-hidden
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`text-accent ${active ? "" : "invisible"}`}
    >
      <path d="M3 8.5l3.2 3L13 4.5" />
    </svg>
  );
}
