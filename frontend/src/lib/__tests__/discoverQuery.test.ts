import { describe, expect, it } from "vitest";
import {
  EMPTY_DISCOVER,
  discoverApiQuery,
  discoverFromParams,
  discoverToParams,
  disciplineOptions,
  isDiscoverEmpty,
  pruneDisciplines,
  stayWeeks,
  weekStart,
  type DiscoverValue,
} from "../discoverQuery";

const summer: DiscoverValue = {
  ...EMPTY_DISCOVER,
  months: [5, 6],
  stay: "2",
  sports: ["kitesurf"],
  disciplines: ["kitesurf:foil"],
  levels: ["advanced"],
  waters: ["flach"],
};

describe("discoverQuery", () => {
  it("offers disciplines only for the chosen sports", () => {
    expect(disciplineOptions([])).toEqual([]);
    expect(disciplineOptions(["wing", "surf"])).toEqual([]);
    expect(disciplineOptions(["kitesurf"])).toEqual(["kitesurf:twintip", "kitesurf:foil", "kitesurf:wave"]);
  });

  it("drops disciplines whose sport was removed", () => {
    const v = { ...summer, sports: ["windsurf"] };
    expect(pruneDisciplines(v).disciplines).toEqual([]);
    expect(pruneDisciplines(summer)).toBe(summer);
  });

  it("counts a weekend as one week", () => {
    expect(stayWeeks(null)).toBeUndefined();
    expect(stayWeeks("we")).toBe(1);
    expect(stayWeeks("4")).toBe(4);
  });

  it("knows when nothing is chosen", () => {
    expect(isDiscoverEmpty(EMPTY_DISCOVER)).toBe(true);
    expect(isDiscoverEmpty({ ...EMPTY_DISCOVER, waters: ["welle"] })).toBe(false);
  });

  it("round-trips through the URL", () => {
    const params = discoverToParams(summer);
    expect(params.toString()).toBe(
      "mode=entdecken&months=5%2C6&stay=2&sports=kitesurf&disciplines=kitesurf%3Afoil&levels=advanced&waters=flach",
    );
    expect(discoverFromParams(params)).toEqual(summer);
  });

  it("ignores unknown and invalid URL values", () => {
    const v = discoverFromParams(
      new URLSearchParams("months=0,5,5,13,x&stay=9&sports=kitesurf,golf&disciplines=windsurf:wave,kitesurf:wave&levels=god&waters=welle"),
    );
    expect(v.months).toEqual([5]);
    expect(v.stay).toBeNull();
    expect(v.sports).toEqual(["kitesurf"]);
    expect(v.disciplines).toEqual(["kitesurf:wave"]);
    expect(v.levels).toEqual([]);
    expect(v.waters).toEqual(["welle"]);
  });

  it("exact dates win over months in the URL", () => {
    const v = discoverFromParams(new URLSearchParams("from=2027-05-03&to=2027-05-16&months=7&stay=2"));
    expect(v).toMatchObject({ cal: "exact", from: "2027-05-03", to: "2027-05-16", months: [], stay: null });
  });

  it("builds the API query from months and a stay", () => {
    expect(discoverApiQuery(summer)).toEqual({
      months: "5,6",
      stay: 2,
      sports: "kitesurf",
      disciplines: "kitesurf:foil",
      levels: "advanced",
      waters: "flach",
    });
    expect(discoverApiQuery(EMPTY_DISCOVER)).toEqual({});
  });

  it("turns exact dates into a week range", () => {
    const q = discoverApiQuery({ ...EMPTY_DISCOVER, cal: "exact", from: "2027-05-03", to: "2027-05-16" });
    expect(q.weeks).toMatch(/^\d+-\d+$/);
    expect(q.months).toBeUndefined();
  });

  it("finds the Monday of an ISO week this year or next", () => {
    const today = new Date(2026, 11, 14); // Mon 14 Dec 2026, ISO week 51
    const w51 = weekStart(51, today);
    expect([w51.getFullYear(), w51.getMonth(), w51.getDate()]).toEqual([2026, 11, 14]);
    const w20 = weekStart(20, today); // already past this year → next year
    expect(w20.getFullYear()).toBe(2027);
    expect(w20.getDay()).toBe(1);
  });
});
