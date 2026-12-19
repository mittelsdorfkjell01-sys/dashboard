import { describe, expect, it } from "vitest";
import { currentR2Summary } from "../r2Summary";
import type { ForecastHour } from "../api";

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
