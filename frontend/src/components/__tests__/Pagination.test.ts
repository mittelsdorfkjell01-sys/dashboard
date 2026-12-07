import { describe, expect, it } from "vitest";
import { pageWindow } from "../Pagination";

describe("pageWindow", () => {
  it("lists every page when there are few", () => {
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("collapses long ranges around the current page", () => {
    expect(pageWindow(9, 17)).toEqual([1, "gap", 8, 9, 10, "gap", 17]);
  });

  it("keeps the first and last pages reachable at the edges", () => {
    expect(pageWindow(1, 17)).toEqual([1, 2, 3, 4, "gap", 17]);
    expect(pageWindow(17, 17)).toEqual([1, "gap", 14, 15, 16, 17]);
  });
});
