import { describe, expect, it } from "vitest";
import { AREA_KINDS, catalogCategory, gearName, inArea, KIND_ORDER, parseArea } from "../gear";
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
    expect(catalogCategory("board", "kitesurf")).toBe("kiteboard");
    expect(catalogCategory("board", "windsurf")).toBe("windsurf_board");
    expect(catalogCategory("board", "wing")).toBeNull();
    expect(catalogCategory("helmet", "body")).toBeNull();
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
