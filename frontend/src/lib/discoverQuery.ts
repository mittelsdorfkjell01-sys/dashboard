import type { DiscoverQuery } from "./api";
import { weeksFromWhen } from "./searchSubmit";

/**
 * „Entdecken“ — the search's second tab: a time of year and a kind of riding,
 * no place. Everything is optional; the two halves combine.
 *
 *  - Wann: exact dates (Genau) or flexible months, optionally with a stay
 *    length (Flexibel). Months + a length ask for each spot's best run of
 *    that many consecutive weeks inside the months.
 *  - Was: sports, disciplines per sport, level, water.
 *
 * The URL carries it as `/search?mode=entdecken&…` so a result can be shared
 * and the back button returns to the same answer.
 */

export const DISCOVER_SPORTS = ["kitesurf", "windsurf", "wing", "surf"] as const;
/** Disciplines per sport; keys are `sport:discipline` in the URL and API. */
export const DISCOVER_DISCIPLINES: Record<string, readonly string[]> = {
  kitesurf: ["twintip", "foil", "wave"],
  windsurf: ["freeride", "wave", "foil"],
};
export const DISCOVER_LEVELS = ["beginner", "advanced", "expert"] as const;
export const DISCOVER_WATERS = ["flach", "chop", "welle"] as const;
/** Stay lengths: a weekend counts as one week of climatology. */
export const DISCOVER_STAYS = ["we", "1", "2", "3", "4"] as const;
export type DiscoverStay = (typeof DISCOVER_STAYS)[number];

export interface DiscoverValue {
  cal: "flex" | "exact";
  /** Flexible: chosen months (1..12) in the order of the next twelve months. */
  months: number[];
  stay: DiscoverStay | null;
  /** Exact: yyyy-mm-dd. */
  from: string | null;
  to: string | null;
  sports: string[];
  /** `sport:discipline` keys. */
  disciplines: string[];
  levels: string[];
  waters: string[];
}

export const EMPTY_DISCOVER: DiscoverValue = {
  cal: "flex",
  months: [],
  stay: null,
  from: null,
  to: null,
  sports: [],
  disciplines: [],
  levels: [],
  waters: [],
};

/** Disciplines the chosen sports allow (empty → the row shows Kite's, disabled). */
export function disciplineOptions(sports: readonly string[]): string[] {
  const out: string[] = [];
  for (const sport of sports) {
    for (const d of DISCOVER_DISCIPLINES[sport] ?? []) out.push(`${sport}:${d}`);
  }
  return out;
}

/** Drop disciplines whose sport is no longer chosen. */
export function pruneDisciplines(v: DiscoverValue): DiscoverValue {
  const allowed = new Set(disciplineOptions(v.sports));
  const disciplines = v.disciplines.filter((d) => allowed.has(d));
  return disciplines.length === v.disciplines.length ? v : { ...v, disciplines };
}

export function stayWeeks(stay: DiscoverStay | null): number | undefined {
  if (!stay) return undefined;
  return stay === "we" ? 1 : Number(stay);
}

export function isDiscoverEmpty(v: DiscoverValue): boolean {
  return (
    v.months.length === 0 && !v.stay && !v.from &&
    v.sports.length === 0 && v.levels.length === 0 && v.waters.length === 0
  );
}

const list = (values: readonly (string | number)[]) => values.join(",");

export function discoverToParams(v: DiscoverValue): URLSearchParams {
  const p = new URLSearchParams({ mode: "entdecken" });
  if (v.cal === "exact" && v.from) {
    p.set("from", v.from);
    if (v.to) p.set("to", v.to);
  } else {
    if (v.months.length) p.set("months", list(v.months));
    if (v.stay) p.set("stay", v.stay);
  }
  if (v.sports.length) p.set("sports", list(v.sports));
  if (v.disciplines.length) p.set("disciplines", list(v.disciplines));
  if (v.levels.length) p.set("levels", list(v.levels));
  if (v.waters.length) p.set("waters", list(v.waters));
  return p;
}

function pickList<T extends string>(raw: string | null, allowed: readonly T[]): T[] {
  if (!raw) return [];
  const out: T[] = [];
  for (const part of raw.split(",")) {
    const key = part.trim() as T;
    if (allowed.includes(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function discoverFromParams(p: URLSearchParams): DiscoverValue {
  const from = p.get("from");
  const to = p.get("to");
  const exact = Boolean(from && ISO_DATE.test(from));
  const months = (p.get("months") ?? "")
    .split(",")
    .map(Number)
    .filter((m, i, all) => Number.isInteger(m) && m >= 1 && m <= 12 && all.indexOf(m) === i);
  const stay = p.get("stay");
  const sports = pickList(p.get("sports"), DISCOVER_SPORTS);
  return pruneDisciplines({
    cal: exact ? "exact" : "flex",
    months: exact ? [] : months,
    stay: !exact && DISCOVER_STAYS.includes(stay as DiscoverStay) ? (stay as DiscoverStay) : null,
    from: exact ? from : null,
    to: exact && to && ISO_DATE.test(to) ? to : null,
    sports,
    disciplines: pickList(p.get("disciplines"), disciplineOptions(sports)),
    levels: pickList(p.get("levels"), DISCOVER_LEVELS),
    waters: pickList(p.get("waters"), DISCOVER_WATERS),
  });
}

export function discoverApiQuery(v: DiscoverValue): DiscoverQuery {
  const q: DiscoverQuery = {};
  if (v.cal === "exact" && v.from) {
    q.weeks = weeksFromWhen({ mode: "range", from: v.from, to: v.to ?? undefined });
  } else {
    if (v.months.length) q.months = list(v.months);
    const stay = stayWeeks(v.stay);
    if (stay) q.stay = stay;
  }
  if (v.sports.length) q.sports = list(v.sports);
  if (v.disciplines.length) q.disciplines = list(v.disciplines);
  if (v.levels.length) q.levels = list(v.levels);
  if (v.waters.length) q.waters = list(v.waters);
  return q;
}

/** Monday of an ISO week in the year it next comes round (this year or next). */
export function weekStart(week: number, today = new Date()): Date {
  const mondayOf = (year: number) => {
    const jan4 = new Date(year, 0, 4);
    const monday = new Date(jan4);
    monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7) + (week - 1) * 7);
    return monday;
  };
  const thisYear = mondayOf(today.getFullYear());
  const lastDay = new Date(thisYear);
  lastDay.setDate(thisYear.getDate() + 6);
  return lastDay < new Date(today.getFullYear(), today.getMonth(), today.getDate())
    ? mondayOf(today.getFullYear() + 1)
    : thisYear;
}
