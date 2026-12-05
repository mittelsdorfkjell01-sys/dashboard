import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { bandFor, ordered, RangeCount, RANGE_GROW_MS, RANGE_HOLD_MS, rangeAdvanceDelay, stayLength } from "../RangeBand";

// December 2026: the 1st is a Tuesday, so the 4th (Thu) sits in column 3 and
// the 7th (Mon) in column 0 of the next row.
const stay = { from: "2026-12-04", to: "2026-12-07" };
const at = (iso: string, col: number, growing = false, extra: Partial<Parameters<typeof bandFor>[0]> = {}) =>
  bandFor({ iso, ...stay, col, firstOfMonth: false, lastOfMonth: false, growing, ...extra });
const html = (el: ReactElement | null) => (el ? renderToStaticMarkup(el) : "");

describe("stay band (Z1)", () => {
  it("counts both ends of the stay", () => {
    expect(stayLength("2026-12-04", "2026-12-07")).toBe(4);
    expect(stayLength("2026-12-30", "2027-01-02")).toBe(4);
  });

  it("runs from the middle of the arrival to the middle of the departure", () => {
    expect(html(at("2026-12-04", 3).band)).toContain("left-1/2 right-0");
    expect(html(at("2026-12-05", 4).band)).toContain("left-0 right-0");
  });

  it("rounds off at the end of a week row and leaves no band beside a departure that starts a row", () => {
    expect(html(at("2026-12-06", 6).band)).toContain("rounded-r-full");
    expect(at("2026-12-07", 0).band).toBeNull();
    expect(at("2026-12-07", 0).day.edge).toBe(true);
  });

  it("draws nothing outside the stay, for an unfinished stay, or for a single day", () => {
    expect(at("2026-12-08", 1).band).toBeNull();
    expect(bandFor({ iso: "2026-12-04", from: "2026-12-04", col: 3, firstOfMonth: false, lastOfMonth: false, growing: false }).band).toBeNull();
    expect(bandFor({ iso: "2026-12-04", from: "2026-12-04", to: "2026-12-04", col: 3, firstOfMonth: false, lastOfMonth: false, growing: false }).band).toBeNull();
  });

  it("while growing, delays each day's piece by its place in the stay and fills the departure last", () => {
    const third = html(at("2026-12-06", 6, true).band);
    expect(third).toContain("swd-range-grow");
    expect(third).toContain("--swd-range-k:2");
    expect(third).toContain(`--swd-range-step:${(RANGE_GROW_MS / 4).toFixed(1)}ms`);
    const departure = at("2026-12-07", 0, true).day;
    expect(departure.arriving).toBe(true);
    expect(departure.edgeStyle).toEqual({ animationDelay: `${Math.round(3 * RANGE_GROW_MS / 4)}ms` });
    expect(html(at("2026-12-05", 4, false).band)).not.toContain("swd-range-grow");
  });
});

describe("day count under the calendar", () => {
  // The count is the only bold part; the rest of the line follows it.
  const line = (from?: string, to?: string) => renderToStaticMarkup(<RangeCount from={from} to={to} />);
  const bold = (n: string) => `tabular-nums text-ink">${n}</span>`;

  it("counts both ends of the stay", () => {
    expect(line("2026-12-04", "2026-12-07")).toContain(`${bold("4 Tage")} ausgewählt</p>`);
  });

  it("says one day for a single day and asks for the departure while it is open", () => {
    expect(line("2026-12-04", "2026-12-04")).toContain(`${bold("1 Tag")} ausgewählt</p>`);
    expect(line("2026-12-04")).toContain(`${bold("1 Tag")} ausgewählt · Abreise wählen</p>`);
  });

  it("keeps its line but says nothing before a day is chosen", () => {
    const empty = line();
    expect(empty).toContain("min-h-6");
    expect(empty).not.toContain("ausgewählt");
  });

  it("orders a stay dragged backwards", () => {
    expect(ordered("2026-12-07", "2026-12-04")).toEqual(["2026-12-04", "2026-12-07"]);
  });
});

describe("move to the sport step", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("waits for the band to run and hold", () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(rangeAdvanceDelay()).toBe(RANGE_GROW_MS + RANGE_HOLD_MS);
  });

  it("waits only briefly under reduced motion", () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    expect(rangeAdvanceDelay()).toBe(300);
  });
});
