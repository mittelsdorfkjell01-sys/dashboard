import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { NormalizedForecastDay, NormalizedForecastHour, NormalizedForecastSeries } from "../../../lib/forecastNormalization";
import { SpotDataScopeProvider } from "../../../state/SpotDataScope";
import DaySideColumn from "./DaySideColumn";

const DATE = "2026-09-03";

function hour(h: number, withModels: boolean): NormalizedForecastHour {
  const models = { icon_d2: 10 + h / 2, ecmwf_ifs: 8 + h / 2, ncep_gfs_global: 6 + h / 2 };
  const values = Object.values(models);
  return {
    time: `${DATE}T${String(h).padStart(2, "0")}:00:00Z`,
    utcKey: `${DATE}T${String(h).padStart(2, "0")}:00:00.000Z`,
    localDate: DATE,
    localTime: `${String(h).padStart(2, "0")}:00`,
    localHour: h,
    localMinute: h * 60,
    wind: 8 + h / 2,
    wind_spread: { low: Math.min(...values), median: 8 + h / 2, high: Math.max(...values), n: 3 },
    wind_models: withModels ? models : null,
  } as NormalizedForecastHour;
}

function forecast(withModels: boolean): NormalizedForecastSeries {
  const day = {
    date: DATE,
    local_date: DATE,
    confidence: "hoch",
    confidenceSource: "spread",
    detail: "hourly",
    summary: { wind_avg: 12, wind_max: 16, gust_max: 21, weather_condition: "partly_cloudy" },
    hours: Array.from({ length: 17 }, (_, i) => hour(6 + i, withModels)),
  } as NormalizedForecastDay;
  return {
    spot_id: "spot",
    model: "surfwinddata",
    generated_at: `${DATE}T05:00:00Z`,
    stale: false,
    timezone: "UTC",
    timezoneStatus: { requested: "UTC", effective: "UTC", status: "valid" },
    availability: { atmosphere: "available", solar: "available", marine: "available" },
    diagnostics: [],
    days: [day],
  } as NormalizedForecastSeries;
}

function render(data: NormalizedForecastSeries): string {
  return renderToStaticMarkup(
    <SpotDataScopeProvider forecast={data}>
      <DaySideColumn forecast={data} />
    </SpotDataScopeProvider>,
  );
}

describe("DaySideColumn model spread", () => {
  it("names every model, offers the picker and lists the shown hour per model, strongest first", () => {
    const html = render(forecast(true));
    expect(html).toContain("Modellspanne");
    // Picker: all three models picked to start with.
    expect(html).toContain("Modelle");
    expect(html).toContain("3 von 3");
    expect(html).toContain('aria-haspopup="dialog"');
    // No hour or wind window in the header or above the list any more (2026-12-29).
    expect(html).not.toContain("Uhr");
    const icon = html.indexOf("ICON-D2");
    const ifs = html.indexOf("ECMWF IFS");
    const gfs = html.indexOf("GFS<");
    expect(icon).toBeGreaterThan(-1);
    expect(ifs).toBeGreaterThan(icon);
    expect(gfs).toBeGreaterThan(ifs);
    // The column takes the day's height on wide screens instead of its own.
    expect(html).toContain("lg:absolute lg:inset-0");
  });

  it("keeps the plain spread without a picker for a forecast without per-model values", () => {
    const html = render(forecast(false));
    expect(html).toContain("Modellspanne");
    expect(html).not.toContain('aria-haspopup="dialog"');
    expect(html).not.toContain("ICON-D2");
  });
});
