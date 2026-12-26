import { describe, expect, it } from "vitest";
import { currentR2Summary, servableR2Forecast } from "../r2Summary";
import type { ForecastHour, ForecastSeries } from "../api";

describe("R2 forecast summary", () => {
  const hour = (time: string) => ({ time, provenance: { valid_at: time, availability: "available",
    observation_type: "forecast", source_type: "forecast" } }) as ForecastHour;
  const file = { spot_id: "abc", model: "test", timezone: "UTC", generated_at: "2026-12-19T10:00Z",
    valid_until: "2026-12-19T13:00Z", hours: [hour("2026-12-19T10:00Z"), hour("2026-12-19T11:00Z")] };
  it("uses the later hour on a tie", () => {
    expect(currentR2Summary(file, "abc", Date.parse("2026-12-19T10:30Z"))?.hour).toBe(file.hours[1]);
  });
  it("falls back for a different spot, an expired file or no eligible hour", () => {
    expect(currentR2Summary(file, "other", Date.parse(file.generated_at))).toBeNull();
    expect(currentR2Summary(file, "abc", Date.parse(file.valid_until))).toBeNull();
    expect(currentR2Summary({ ...file, hours: [] }, "abc", Date.parse(file.generated_at))).toBeNull();
  });
});

describe("R2 full forecast file", () => {
  const day = { detail: "hourly", hours: [{ time: "2026-12-19T10:00Z" }] };
  const file = {
    spot_id: "abc", model: "surfwinddata", generated_at: "2026-12-19T10:00Z",
    valid_until: "2026-12-19T13:00Z", stale: false, days: Array.from({ length: 10 }, () => day),
    availability: { atmosphere: "available", solar: "available", marine: "not_applicable_inland" },
  } as unknown as ForecastSeries;

  it("serves a fresh file unchanged and cuts the requested days", () => {
    const served = servableR2Forecast(file, "abc", Date.parse("2026-12-19T11:00Z"), 2);
    expect(served?.days).toHaveLength(2);
    expect(served?.stale).toBe(false);
    expect(served?.availability?.atmosphere).toBe("available");
  });

  it("marks a file past valid_until stale, like the API", () => {
    const served = servableR2Forecast(file, "abc", Date.parse("2026-12-19T15:00Z"));
    expect(served?.stale).toBe(true);
    expect(served?.availability).toEqual({
      atmosphere: "available_stale", solar: "available_stale", marine: "not_applicable_inland",
    });
  });

  it("leaves foreign, incomplete and too old files to the API", () => {
    expect(servableR2Forecast(file, "other", Date.parse("2026-12-19T11:00Z"))).toBeNull();
    expect(servableR2Forecast({ ...file, days: file.days.slice(0, 9) }, "abc", Date.parse("2026-12-19T11:00Z"))).toBeNull();
    expect(servableR2Forecast(file, "abc", Date.parse("2026-12-20T01:00:01Z"))).toBeNull();
  });
});
