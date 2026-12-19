import { t } from "i18next";
import { sportLabel } from "./labels";
import { monthNames, pick } from "./i18n/locale";
import { weekStart, type DiscoverValue } from "./discoverQuery";

// Labels and summaries for „Entdecken“ — shared by the search panel and the
// results page (which must not pull the whole panel in for them).

export function nextTwelveMonths(today = new Date()): { month: number; year: number }[] {
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
    return { month: d.getMonth() + 1, year: d.getFullYear() };
  });
}

export function monthShort(m: number): string {
  return monthNames()[m - 1].slice(0, 3);
}

export function monthsLabel(months: number[]): string {
  if (!months.length) return "";
  const order = nextTwelveMonths().map((x) => x.month);
  const sorted = [...months].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const contiguous = sorted.every((m, i) => i === 0 || order.indexOf(m) === order.indexOf(sorted[i - 1]) + 1);
  if (contiguous && sorted.length > 2) return `${monthShort(sorted[0])}–${monthShort(sorted[sorted.length - 1])}`;
  return sorted.map(monthShort).join(", ");
}

export const ISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const parseIso = (s: string | null) => (s ? new Date(`${s}T00:00:00`) : null);
export const dayLabel = (s: string) => {
  const d = parseIso(s)!;
  return pick(`${d.getDate()}. ${monthShort(d.getMonth() + 1)}`, `${d.getDate()} ${monthShort(d.getMonth() + 1)}`);
};

// Typed label lookups (the i18n keys are checked, template keys are not).
export const discLabel = (d: string): string =>
  ({
    twintip: t("search.panel.d_twintip"),
    foil: t("search.panel.d_foil"),
    wave: t("search.panel.d_wave"),
    freeride: t("search.panel.d_freeride"),
  })[d] ?? d;
export const levelLabel = (l: string): string =>
  ({
    beginner: t("search.panel.l_beginner"),
    advanced: t("search.panel.l_advanced"),
    expert: t("search.panel.l_expert"),
  })[l] ?? l;
export const waterLabel = (w: string): string =>
  ({ flach: t("search.panel.w_flach"), chop: t("search.panel.w_chop"), welle: t("search.panel.w_welle") })[w] ?? w;
export const stayLabel = (s: string): string =>
  ({
    we: t("search.panel.stay_we"),
    "1": t("search.panel.stay_1"),
    "2": t("search.panel.stay_2"),
    "3": t("search.panel.stay_3"),
    "4": t("search.panel.stay_4"),
  })[s] ?? s;

export function whenSummary(v: DiscoverValue): string {
  if (v.cal === "exact" && v.from) return v.to && v.to !== v.from ? `${dayLabel(v.from)} – ${dayLabel(v.to)}` : dayLabel(v.from);
  if (v.cal === "flex" && v.months.length) {
    return [v.stay ? stayLabel(v.stay) : "", monthsLabel(v.months)].filter(Boolean).join(" · ");
  }
  return "";
}

export function whatSummary(v: DiscoverValue): string {
  return [
    ...v.sports.map(sportLabel),
    ...v.disciplines.map((d) => discLabel(d.split(":")[1])),
    ...v.levels.map(levelLabel),
    ...v.waters.map(waterLabel),
  ]
    .filter((x, i, all) => all.indexOf(x) === i)
    .join(", ");
}

/** "9.–22. Mai" for an ISO week run [first, last] in the year it next comes round. */
export function weekRunLabel(run: [number, number], today = new Date()): string {
  const start = weekStart(run[0], today);
  const end = weekStart(run[1], today);
  end.setDate(end.getDate() + 6);
  const day = (d: Date) => pick(`${d.getDate()}.`, `${d.getDate()}`);
  const month = (d: Date) => monthNames()[d.getMonth()];
  if (start.getMonth() === end.getMonth()) {
    return pick(`${day(start)}–${day(end)} ${month(end)}`, `${day(start)}–${day(end)} ${month(end)}`);
  }
  return pick(
    `${day(start)} ${month(start)} – ${day(end)} ${month(end)}`,
    `${day(start)} ${month(start)} – ${day(end)} ${month(end)}`,
  );
}
