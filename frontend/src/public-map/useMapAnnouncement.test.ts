import i18next from "i18next";
import { afterAll, describe, expect, it } from "vitest";
import "../lib/i18n";
import { announcementFor } from "./useMapAnnouncement";
import type { TileHour } from "./ForecastTile";

describe("announcementFor (option 40)", () => {
  afterAll(() => i18next.changeLanguage("de"));
  // An hour within the next 20 h, so no weekday is said.
  const at = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 3 * 3_600_000;
  const hours = new Map<number, TileHour>([[at, { wind: 18 } as TileHour]]);
  const base = { mode: "wind" as const, fieldAt: at, hours, spotName: "Spot A", windUnit: "kn" as const, waveUnit: "m" as const };

  it("says the hour with „Uhr“ in German", async () => {
    await i18next.changeLanguage("de");
    expect(announcementFor(base)).toMatch(/^Windkarte, \d{1,2} Uhr, 18 Knoten am Spot Spot A$/);
  });

  it("says the hour with its minutes in English, never a bare number", async () => {
    await i18next.changeLanguage("en");
    expect(announcementFor(base)).toMatch(/^Wind map, \d{2}:00, 18 knots at Spot A$/);
  });
});
