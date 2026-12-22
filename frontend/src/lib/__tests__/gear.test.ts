import { describe, expect, it } from "vitest";
import { AREA_KINDS, catalogCategories, fitsArea, gearName, inArea, KIND_ORDER, parseArea, seasonYear } from "../gear";
import { de } from "../i18n/locales/de";
import { en } from "../i18n/locales/en";

describe("gear", () => {
  it("reads sizes with a comma or a point and refuses anything else", () => {
    expect(["9", "9,5", " 5.7 "].map(parseArea)).toEqual([9, 9.5, 5.7]);
    expect(["", "0", "-3", "groß", "9,5,1", "500"].map(parseArea)).toEqual([null, null, null, null, null, null]);
  });

  it("groups and names every kind the form offers, in both languages", () => {
    for (const kind of new Set(Object.values(AREA_KINDS).flat())) expect(KIND_ORDER).toContain(kind);
    for (const kind of KIND_ORDER)
      for (const texts of [de, en]) {
        expect(texts.gear.kinds[kind]).toBeTruthy();
        expect(texts.gear.sizeExample[kind]).toBeTypeOf("string");
      }
  });

  it("looks a board up in the catalogue of its sport", () => {
    expect(catalogCategories("board", "kitesurf")).toEqual(["kiteboard", "foil_board"]);
    expect(catalogCategories("board", "windsurf")).toEqual(["windsurf_board"]);
    expect(catalogCategories("board", "wing")).toEqual(["foil_board"]);
    expect(catalogCategories("helmet", "body")).toEqual([]);
    expect(catalogCategories("wetsuit", "body")).toEqual([]);
  });

  it("offers surfers no windsurf fins and the other way round", () => {
    const fin = { category: "fin", subtype: "surf" };
    expect([fitsArea(fin, "surf"), fitsArea(fin, "windsurf"), fitsArea({ category: "foil", subtype: null }, "wing")]).toEqual([true, false, true]);
  });

  it("shows a season only where it is a year", () => {
    expect(["2026", "2025/2026", "S27"].map(seasonYear)).toEqual(["2026", "2025/2026", "S27"]);
    expect(["Unknown", "Current catalogue (checked 2026-10-24)"].map(seasonYear)).toEqual([null, null]);
  });

  it("shows shared gear under each of its sports, clothing only under its own filter", () => {
    const foil = { kind: "foil" as const, sports: ["wing" as const, "kitesurf" as const] };
    expect([inArea(foil, "wing"), inArea(foil, "kitesurf"), inArea(foil, "windsurf"), inArea(foil, "body")]).toEqual([true, true, false, false]);
    expect(inArea({ kind: "wetsuit", sports: [] }, "body")).toBe(true);
  });

  it("names gear by what is known", () => {
    expect(gearName({ catalogItem: null, brandText: "Mystic", modelText: null })).toBe("Mystic");
    expect(gearName({ catalogItem: null, brandText: null, modelText: null })).toBe("");
  });
});
