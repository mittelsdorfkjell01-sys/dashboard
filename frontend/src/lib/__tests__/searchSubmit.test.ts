import { describe, expect, it } from "vitest";
import {
  buildSearchParams,
  EMPTY_SEARCH,
  isCompleteRange,
  loadSearchDraft,
  rankNameMatches,
  saveSearchDraft,
  searchDateRangeLabel,
  weeksFromWhen,
  whenLabel,
} from "../searchSubmit";

describe("isCompleteRange (when the guided search moves on to the sport)", () => {
  it("waits after the first tap: a start alone is not a stay yet", () => {
    expect(isCompleteRange({ mode: "range", from: "2026-12-05" })).toBe(false);
  });

  it("moves on once the end is picked, including a one-day stay", () => {
    expect(isCompleteRange({ mode: "range", from: "2026-12-05", to: "2026-12-09" })).toBe(true);
    expect(isCompleteRange({ mode: "range", from: "2026-12-05", to: "2026-12-05" })).toBe(true);
  });

  it("does not treat a month or an open time as a date range", () => {
    expect(isCompleteRange({ mode: "flex", month: 6 })).toBe(false);
    expect(isCompleteRange(null)).toBe(false);
  });

  it("shows a one-day stay as a single date", () => {
    expect(whenLabel({ mode: "range", from: "2026-12-05", to: "2026-12-05" })).toBe("5.12.");
  });
});

describe("buildSearchParams", () => {
  it("keeps an empty search as the intentional discovery route", () => {
    expect(buildSearchParams(EMPTY_SEARCH).toString()).toBe("");
  });

  it("preserves the chosen place, sport and date context", () => {
    const params = buildSearchParams({
      ...EMPTY_SEARCH,
      whereText: "Tarifa",
      whereSel: { label: "Tarifa", kind: "region", id: "region-1" },
      when: { mode: "range", from: "2026-10-03", to: "2026-10-04" },
      which: ["kitesurf"],
    });

    expect(params.get("q")).toBe("Tarifa");
    expect(params.get("region_id")).toBe("region-1");
    expect(params.get("sport")).toBe("kitesurf");
    expect(params.get("weeks")).toBe("40-40");
    expect(params.get("from")).toBe("2026-10-03");
    expect(params.get("to")).toBe("2026-10-04");
  });

  it("sends only the single supported sport selection", () => {
    const params = buildSearchParams({
      ...EMPTY_SEARCH,
      which: ["kitesurf", "wing"],
    });
    expect(params.get("sport")).toBe("kitesurf");
    expect(params.has("sports")).toBe(false);
  });
});

describe("calendar dates", () => {
  it("uses the entered calendar day for ISO weeks without a UTC date shift", () => {
    expect(weeksFromWhen({ mode: "range", from: "2026-10-05" })).toBe("41-41");
  });

  it("formats exact ranges without changing their calendar dates", () => {
    const range = { mode: "range", from: "2026-10-05", to: "2026-11-02" } as const;
    expect(whenLabel(range)).toBe("5.10. – 2.11.");
    expect(searchDateRangeLabel(range.from, range.to)).toBe("5. Oktober – 2. November");
  });
});

describe("search draft", () => {
  it("restores the last search without depending on browser storage", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
    const draft = { ...EMPTY_SEARCH, whereText: "Tarifa", which: ["kitesurf"] };

    saveSearchDraft(draft, storage);
    expect(loadSearchDraft(storage)).toMatchObject(draft);
    saveSearchDraft(null, storage);
    expect(loadSearchDraft(storage)).toEqual(EMPTY_SEARCH);
  });
});

describe("rankNameMatches", () => {
  const names = ["Kiel Stein", "Stein", "Steinwarder", "Weststrand", "Laboe"];
  const rank = (q: string) => rankNameMatches(names, q, (n) => n);

  it("puts the exact name first, then name prefixes, word prefixes and substrings", () => {
    expect(rank("stein")).toEqual(["Stein", "Steinwarder", "Kiel Stein"]);
    expect(rank("st")).toEqual(["Stein", "Steinwarder", "Kiel Stein", "Weststrand"]);
  });

  it("drops non-matching names and leaves an empty query untouched", () => {
    expect(rank("xyz")).toEqual([]);
    expect(rank("  ")).toEqual(names);
  });
});
