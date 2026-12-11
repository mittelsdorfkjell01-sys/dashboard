import { describe, expect, it } from "vitest";
import { dateTimeFormat } from "../intlFormat";

describe("dateTimeFormat", () => {
  it("hands out one formatter per locale and options", () => {
    const a = dateTimeFormat("de-DE", { weekday: "short", timeZone: "UTC" });
    expect(dateTimeFormat("de-DE", { weekday: "short", timeZone: "UTC" })).toBe(a);
    expect(dateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" })).not.toBe(a);
    expect(dateTimeFormat("de-DE", { weekday: "long", timeZone: "UTC" })).not.toBe(a);
  });

  it("formats exactly like a fresh formatter", () => {
    const options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Lisbon" };
    const instant = Date.UTC(2026, 6, 1, 13, 5);
    expect(dateTimeFormat("de-DE", options).format(instant)).toBe(new Intl.DateTimeFormat("de-DE", options).format(instant));
  });
});
