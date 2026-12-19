import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import * as api from "../../lib/api";
import type { Spot } from "../../lib/types";
import { sportLabelShort } from "../../lib/labels";
import { spotPath } from "../../lib/spotRoutes";
import { windColor } from "../../lib/windScale";
import Segmented from "../ui/Segmented";
import ExplainLink from "../ExplainLink";
import { HELP_ANCHOR } from "../../lib/infoSections";
import { t } from "i18next";
import { monthNames } from "../../lib/i18n/locale";
import { ChevronDownIcon } from "../../lib/icons";

const MONTHS_SHORT = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];

type Floor = "10" | "15" | "20";
const FLOOR_WINDOWS: Record<Floor, api.WindWindowKey[]> = {
  "10": ["10_15", "15_20", "20_30", "30_plus"],
  "15": ["15_20", "20_30", "30_plus"],
  "20": ["20_30", "30_plus"],
};

type Shares = { state: "ready"; months: (number | null)[] } | { state: "loading" | "missing" | "error" };

// One fetch per spot for the whole visit; switching views or wind floor
// recomputes from the same payload.
const cache = new Map<string, Promise<api.WindClimatologyRead>>();
function load(id: string) {
  let hit = cache.get(id);
  if (!hit) {
    hit = api.getWindClimatology(id);
    hit.catch(() => cache.delete(id));
    cache.set(id, hit);
  }
  return hit;
}

/** Share of daylight hours at or above the floor, per month (mean of the
 *  month's quarter-month sections), from the V2 climatology payload. */
function monthShares(data: api.WindClimatologyRead, floor: Floor): (number | null)[] {
  const months: (number | null)[] = Array.from({ length: 12 }, () => null);
  const sections = data.sections ?? [];
  for (let m = 1; m <= 12; m += 1) {
    const own = sections.filter((s) => s.month === m);
    const values = own
      .map((s) => FLOOR_WINDOWS[floor].reduce<number | null>((sum, key) => {
        const v = s.windows[key]?.percent;
        if (typeof v !== "number" || !Number.isFinite(v) || sum == null) return null;
        return sum + v;
      }, 0))
      .filter((v): v is number => v != null);
    months[m - 1] = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  }
  return months;
}

/** Fetches the climatology for the given spots, at most four at a time. */
function useClimatologies(ids: string[]) {
  const [data, setData] = useState<Record<string, api.WindClimatologyRead | "error">>({});
  const key = ids.join("|");
  useEffect(() => {
    let alive = true;
    const queue = key ? key.split("|") : [];
    const worker = async () => {
      while (alive && queue.length) {
        const id = queue.shift()!;
        try {
          const result = await load(id);
          if (alive) setData((current) => ({ ...current, [id]: result }));
        } catch {
          if (alive) setData((current) => ({ ...current, [id]: "error" }));
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    return () => { alive = false; };
  }, [key]);
  return data;
}

/**
 * Six fixed steps of 10 % instead of a continuous mix (2026-12-19): the
 * continuous tone put 18 % and 21 % a few percent of colour apart, so two
 * spots could not be told apart. Each step is a clearly separate tone from
 * the band up to the wind colour; the last one goes past it towards the ink
 * (dark in light mode, light in dark mode), so "a lot" stays readable in both
 * themes. Fixed, so tones compare across spots and searches.
 */
const STEP_MIX = [14, 32, 52, 74, 100];
function shareColor(value: number | null, base: string): string {
  if (value == null) return "var(--sw-band)";
  const step = Math.min(5, Math.floor(value / 10));
  if (step >= 5) return `color-mix(in oklab, ${base} 62%, var(--sw-ink))`;
  return `color-mix(in oklab, ${base} ${STEP_MIX[step]}%, var(--sw-band))`;
}

/**
 * Results grouped by region, each spot with a strip of its twelve wind
 * months (chosen 2026-11-24, the right-hand view of the results toggle).
 * The chosen month is outlined; the figure on the right is that month's
 * share of daylight hours at or above the chosen wind. Since 2026-12-19 a
 * tap on any month of a strip chooses that month for the whole list (figure,
 * outline and the month sort follow), the wind floor is a dropdown, and the
 * explanation lives on Daten & Fragen behind the "!" button instead of a
 * legend under the list. Informs, does not rank spots by quality — sorting
 * by the month is the visitor's choice.
 */
export default function RegionWindView({ spots, month }: { spots: Spot[]; month: number }) {
  const [floor, setFloor] = useState<Floor>("15");
  const [sort, setSort] = useState<"month" | "name">("month");
  const [active, setActive] = useState(month);
  useEffect(() => { setActive(month); }, [month]);
  const ids = useMemo(() => spots.map((s) => s.id), [spots]);
  const raw = useClimatologies(ids);
  const names = monthNames();

  const shares = useMemo(() => {
    const out = new Map<string, Shares>();
    for (const spot of spots) {
      const entry = raw[spot.id];
      if (!entry) out.set(spot.id, { state: "loading" });
      else if (entry === "error") out.set(spot.id, { state: "error" });
      else if (entry.status !== "ready" || !entry.sections?.length) out.set(spot.id, { state: "missing" });
      else out.set(spot.id, { state: "ready", months: monthShares(entry, floor) });
    }
    return out;
  }, [spots, raw, floor]);

  const monthValue = (spot: Spot) => {
    const s = shares.get(spot.id);
    return s?.state === "ready" ? s.months[active - 1] ?? null : null;
  };

  const groups = useMemo(() => {
    const sorted = [...spots].sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name, "de");
      return (monthValue(b) ?? -1) - (monthValue(a) ?? -1);
    });
    const byRegion = new Map<string, Spot[]>();
    for (const spot of sorted) {
      const region = spot.regionName || spot.region || "Ohne Region";
      byRegion.set(region, [...(byRegion.get(region) ?? []), spot]);
    }
    return [...byRegion.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spots, sort, shares, active]);

  const base = windColor(Number(floor));

  return (
    <div className="mt-6">
      {/* Dropdown and sort toggle share one line and one size (34px pill on
          the band, caption type), so they read as one row of controls. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
        <label className="relative inline-flex items-center">
          <span className="sr-only">{t("search.windWindow")}</span>
          <select
            value={floor}
            onChange={(event) => setFloor(event.target.value as Floor)}
            className="h-[34px] cursor-pointer appearance-none rounded-full border-0 bg-band pl-3 pr-7 text-caption font-medium text-ink transition-colors duration-fast hover:bg-line"
          >
            {(["10", "15", "20"] as Floor[]).map((value) => (
              <option key={value} value={value}>{t("search.fromKn", { value })}</option>
            ))}
          </select>
          <ChevronDownIcon width={14} height={14} className="pointer-events-none absolute right-2.5 text-muted" aria-hidden="true" />
        </label>
        <Segmented<"month" | "name">
          label={t("search.sort")}
          value={sort}
          onChange={setSort}
          options={[
            { id: "month", label: t("search.monthWind", { month: names[active - 1] }) },
            { id: "name", label: t("search.name") },
          ]}
        />
      </div>

      <div className="mt-6 grid gap-8">
        {groups.map(([region, list]) => (
          <section key={region} aria-label={region}>
            <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2">
              <h2 className="text-lead font-semibold text-ink">{region}</h2>
              <span className="text-caption text-muted">{list.length === 1 ? t("search.spotCountOne") : t("search.spotCount", { count: list.length })}</span>
            </div>
            <div className="mt-1 grid gap-0.5">
              {list.map((spot) => {
                const s = shares.get(spot.id) ?? { state: "loading" as const };
                const value = monthValue(spot);
                const sports = (spot.sports ?? []).map(sportLabelShort).join(" · ");
                return (
                  <div
                    key={spot.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 rounded-card px-2 py-2.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(13rem,2fr)_4rem] sm:items-center"
                  >
                    {/* The name wraps instead of being cut (2026-12-19:
                        "Valdevaqueros - Tarifa" lost its end on phones). */}
                    <Link to={spotPath(spot, "daten")} className="group min-w-0 rounded-card">
                      <span className="block break-words text-body font-semibold text-ink group-hover:underline">{spot.name}</span>
                      {sports && <span className="block text-caption text-muted">{sports}</span>}
                    </Link>
                    <span className="col-span-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1">
                      {s.state === "ready" ? (
                        <span className="grid grid-cols-12 gap-0.5" role="group" aria-label={t("search.windShareAria", { floor, month: names[active - 1], value: value == null ? t("search.noValue") : t("search.percentValue", { value: Math.round(value) }) })}>
                          {s.months.map((v, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => setActive(i + 1)}
                              aria-pressed={i === active - 1}
                              aria-label={`${names[i]}: ${v == null ? t("search.noValue") : t("search.percentValue", { value: Math.round(v) })}`}
                              className="group/cell flex flex-col items-stretch gap-0.5 py-0.5"
                            >
                              <span
                                className={`h-5 rounded-[4px] transition-[outline-color] duration-fast ${i === active - 1 ? "outline outline-2 outline-offset-1 outline-ink" : "group-hover/cell:outline group-hover/cell:outline-1 group-hover/cell:outline-offset-1 group-hover/cell:outline-muted"}`}
                                style={{ background: shareColor(v, base) }}
                              />
                              <span className={`text-center text-micro ${i === active - 1 ? "font-semibold text-ink" : "text-muted"}`} aria-hidden="true">{MONTHS_SHORT[i]}</span>
                            </button>
                          ))}
                        </span>
                      ) : (
                        <span className={`block h-5 rounded-[4px] bg-band ${s.state === "loading" ? "animate-pulse" : ""}`} aria-hidden={s.state === "loading"}>
                          {s.state !== "loading" && (
                            <span className="flex h-full items-center px-2 text-caption text-muted">
                              {s.state === "missing" ? t("search.climateMissing") : t("search.climateUnavailable")}
                            </span>
                          )}
                        </span>
                      )}
                    </span>
                    <span className="text-right sm:col-start-3 sm:row-start-1" aria-live="polite">
                      <span className="block whitespace-nowrap font-figures text-lead font-bold tabular-nums text-ink">{value == null ? "–" : `${Math.round(value)} %`}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      {/* The explanation lives on Daten & Fragen; only its glyph stays here,
          under the list where the legend used to be. */}
      <div className="mt-6 px-2">
        <ExplainLink anchor={HELP_ANCHOR.windMonths} />
      </div>
    </div>
  );
}
