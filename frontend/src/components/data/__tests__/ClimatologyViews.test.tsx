import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { WindClimatologyRead, WindClimatologySection } from "../../../lib/api";
import type { Spot } from "../../../lib/types";

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const QUARTERS: [number, number | "month_end"][] = [[1, 7], [8, 15], [16, 23], [24, "month_end"]];

/** 48 quarter-months with a simple seasonal curve, one window left empty. */
function sections(): WindClimatologySection[] {
  return Array.from({ length: 48 }, (_, i) => {
    const month = Math.floor(i / 4) + 1;
    const [dayStart, dayEnd] = QUARTERS[i % 4];
    const percent = 10 + 8 * Math.cos(((i - 44) / 48) * 2 * Math.PI);
    const window = (p: number) => ({ hours: p, percent: p, hours_per_day: p / 10 });
    return {
      month, section: (i % 4) + 1, day_start: dayStart, day_end: dayEnd,
      date_label: "", calendar_days: dayEnd === "month_end" ? MONTH_DAYS[month - 1] - 23 : 7, daylight_hours: 80,
      windows: { "10_15": window(percent + 5), "15_20": window(percent), "20_30": window(percent / 2), "30_plus": window(0) },
    };
  });
}

const ready: WindClimatologyRead = {
  status: "ready",
  period: { start_year: 1996, end_year: 2025 },
  available_years: { min: 1996, max: 2025 },
  grid: { resolution_degrees: 0.25 },
  updated_at: "2026-11-28T00:00:00Z",
  sections: sections(),
};

vi.mock("../../../lib/hooks", () => ({
  useWindClimatology: () => ({ data: ready, loading: false, error: null, reload: () => undefined }),
}));

const spot = { id: "spot-1" } as Spot;

function withSession(values: Record<string, string>) {
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => values[key] ?? null,
    setItem: () => undefined,
    removeItem: () => undefined,
  });
}

async function render(view: "raster" | "kurve" | "uhr", unit: "percent" | "hours" = "percent") {
  withSession({ "wind-view": view, "wind-unit": unit, "wind-window": "15_20" });
  const { default: Climatology } = await import("../Climatology");
  return renderToStaticMarkup(<Climatology spot={spot} />);
}

describe("Windmonate views", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-28T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("offers the Jahresuhr as a third reading in the view switch", async () => {
    const html = await render("raster");
    expect(html).toContain('aria-label="Raster"');
    expect(html).toContain('aria-label="Kurve"');
    expect(html).toContain('aria-label="Jahresuhr"');
  });

  it("draws the Jahresuhr with today's quarter chosen and only its value in the centre", async () => {
    const html = await render("uhr");
    expect(html).toContain('aria-label="Windmonate als Jahresuhr, Viertelmonat wählen"');
    // Today (28 Nov) is the last quarter of November: index 44 of 48.
    expect(html).toContain('aria-valuenow="44"');
    expect(html).toContain("24.–Ende November · heute");
    expect(html).toContain("Höchstwert");
    expect(html).toContain("Tiefstwert");
    // The centre no longer repeats the date above and below the value.
    expect(html).not.toContain(">heute</span>");
  });

  it("labels the Jahresuhr's scale in hours when the unit is hours", async () => {
    const html = await render("uhr", "hours");
    expect(html).toMatch(/\d h</);
  });

  it("still renders the raster and the curve", async () => {
    expect(await render("raster")).toContain("data-wind-raster");
    expect(await render("kurve")).toContain('aria-label="Windmonate als Kurve, Viertelmonat wählen"');
  });
});
