// "Wann?" panel for the desktop search. The Datum/flexibel toggle (owned by the
// SearchBar and passed as `tab`) picks the mode; this renders only the active
// one, full width:
//  • "date" → a two-month calendar for an explicit range (mode:"range").
//  • "flex" → a month grid (mode:"flex").

import { useState } from "react";
import type { SVGProps } from "react";
import type { WhenValue } from "../../lib/searchSubmit";
import type { WhenTab } from "../MobileSearchWhen";
import { bandFor, RangeCount, useRangeDrag, useRangeGrow } from "./RangeBand";

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const MONTHS_SHORT = ["JAN", "FEB", "MÄR", "APR", "MAI", "JUN", "JUL", "AUG", "SEP", "OKT", "NOV", "DEZ"];
const MONTHS_LONG = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];

const chev = {
  width: "1em",
  height: "1em",
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};
const ChevL = (p: SVGProps<SVGSVGElement>) => (
  <svg {...chev} {...p}><path d="m15 6-6 6 6 6" /></svg>
);
const ChevR = (p: SVGProps<SVGSVGElement>) => (
  <svg {...chev} {...p}><path d="m9 6 6 6-6 6" /></svg>
);

const toISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Mon-first grid of the month; leading blanks as null. */
function monthCells(year: number, month: number): (Date | null)[] {
  const startDow = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = Array.from({ length: startDow }, () => null);
  for (let d = 1; d <= days; d++) cells.push(new Date(year, month, d));
  return cells;
}

const addMonth = (a: { y: number; m: number }, delta: number) => {
  const total = a.y * 12 + a.m + delta;
  return { y: Math.floor(total / 12), m: ((total % 12) + 12) % 12 };
};

export default function SearchWhen({
  value,
  onChange,
  tab,
}: {
  value: WhenValue;
  onChange: (next: WhenValue) => void;
  /** Datum (calendar) or flexibel (month); owned by the SearchBar. */
  tab: WhenTab;
}) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [anchor, setAnchor] = useState({ y: today.getFullYear(), m: today.getMonth() });

  const range = value?.mode === "range" ? value : null;
  const flex = value?.mode === "flex" ? value : null;
  const selMonth = flex?.month ?? null;
  const { handlers, shown, drawn } = useRangeDrag({
    from: range?.from,
    to: range?.to,
    commit: (from, to) => onChange({ mode: "range", from, to }),
  });
  const growing = useRangeGrow(range?.from, range?.to, drawn) && !shown.previewing;

  // Keyboard only: pointer clicks and drags run on the months.
  const clickDay = (d: Date) => {
    if (d < today) return;
    const iso = toISO(d);
    if (!range || range.to || !range.from) {
      onChange({ mode: "range", from: iso });
      return;
    }
    onChange(
      iso < range.from
        ? { mode: "range", from: iso, to: range.from }
        : { mode: "range", from: range.from, to: iso }
    );
  };

  const pickMonth = (month: number) =>
    onChange(selMonth === month ? null : { mode: "flex", month });

  const inRange = (d: Date) => {
    if (!shown.from) return false;
    const iso = toISO(d);
    if (!shown.to) return iso === shown.from;
    return iso >= shown.from && iso <= shown.to;
  };
  const isEdge = (d: Date) => {
    if (!shown.from) return false;
    const iso = toISO(d);
    return iso === shown.from || iso === shown.to;
  };

  const months = [anchor, addMonth(anchor, 1)];

  // ── Datum: two-month calendar, full width ────────────────────────────────
  if (tab === "date") {
    return (
      <div>
      <div className="flex select-none items-start gap-8 touch-none" {...handlers}>
        {months.map((mm, idx) => (
          <div key={idx} className="flex-1">
            <div className="mb-2 flex items-center justify-between">
              <button
                type="button"
                disabled={anchor.y === today.getFullYear() && anchor.m === today.getMonth()}
                onClick={() => setAnchor(addMonth(anchor, -1))}
                aria-label="Vorheriger Monat"
                className={`grid h-11 w-11 place-items-center rounded-card text-ink transition-colors hover:bg-band disabled:opacity-30 ${idx === 0 ? "" : "invisible"}`}
              >
                <ChevL className="text-lead" />
              </button>
              <span className="text-ui font-semibold text-ink">
                {MONTHS_LONG[mm.m]} {mm.y}
              </span>
              <button
                type="button"
                onClick={() => setAnchor(addMonth(anchor, 1))}
                aria-label="Nächster Monat"
                className={`grid h-11 w-11 place-items-center rounded-card text-ink transition-colors hover:bg-band ${idx === months.length - 1 ? "" : "invisible"}`}
              >
                <ChevR className="text-lead" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-y-0.5">
              {WEEKDAYS.map((w) => (
                <span key={w} className="pb-1 text-center text-caption font-medium text-muted">
                  {w}
                </span>
              ))}
              {monthCells(mm.y, mm.m).map((d, i) => {
                if (!d) return <span key={i} />;
                const { band, day } = bandFor({
                  iso: toISO(d), from: shown.from, to: shown.to, col: i % 7,
                  firstOfMonth: d.getDate() === 1,
                  lastOfMonth: d.getDate() === new Date(mm.y, mm.m + 1, 0).getDate(),
                  growing,
                });
                return (
                  <div key={i} className="relative flex justify-center">
                    {band}
                    <button
                      type="button"
                      data-iso={toISO(d)}
                      disabled={d < today}
                      onClick={(event) => { if (event.detail === 0) clickDay(d); }}
                      aria-label={`${d.getDate()}. ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`}
                      aria-pressed={inRange(d)}
                      style={day.edgeStyle}
                      className={`relative z-[1] grid h-11 w-11 place-items-center rounded-full text-ui transition-colors disabled:cursor-default disabled:text-ink/25 ${
                        isEdge(d)
                          ? `bg-teal font-semibold text-white ${day.arriving ? "swd-range-fill" : ""}`
                          : inRange(d)
                          ? "font-medium text-ink"
                          : "text-ink hover:bg-band"
                      }`}
                    >
                      {d.getDate()}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <RangeCount from={shown.from} to={shown.to} growing={growing} />
      </div>
    );
  }

  // ── flexibel: month grid, full width ─────────────────────────────────────
  const monthChip = (active: boolean) =>
    `flex h-11 items-center justify-center rounded-card border px-2 text-ui font-medium transition-colors ${
      active ? "border-accent bg-teal/10 text-accent" : "border-line text-ink hover:border-accent"
    }`;
  return (
    <div>
      <p className="mb-2 text-ui font-medium text-muted">Monat</p>
      <div className="grid grid-cols-6 gap-2">
        {MONTHS_SHORT.map((mon, i) => (
          <button key={mon} type="button" onClick={() => pickMonth(i + 1)} className={monthChip(selMonth === i + 1)}>
            {mon}
          </button>
        ))}
      </div>

    </div>
  );
}
