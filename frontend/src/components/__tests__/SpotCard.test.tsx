import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SpotCard from "../SpotCard";
import type { Spot } from "../../lib/types";
import type { LiveConditionsRead } from "../../lib/api";

vi.mock("react-router-dom", () => ({
  Link: ({ to, children, ...props }: React.PropsWithChildren<{ to: string }>) => (
    <a href={to} {...props}>{children}</a>
  ),
}));

const spot = (over: Partial<Spot> = {}): Spot =>
  ({
    id: "s1",
    slug: "laboe",
    name: "Laboe",
    region: "Kieler Bucht",
    regionName: "Kieler Bucht",
    regionCountry: "DE",
    sports: ["kitesurf"],
    image: "",
    typicalWindKt: 14,
    typicalWaveHeightM: null,
    ...over,
  }) as Spot;

const live = (time: string | null): LiveConditionsRead =>
  ({ spot_id: "s1", model: "consensus", time, current: { wind: 9 } }) as LiveConditionsRead;

describe("SpotCard figures", () => {
  it("leaves the wave slot out when the spot has no wave figure", () => {
    const html = renderToStaticMarkup(<SpotCard spot={spot()} />);
    expect(html).not.toContain("—");
    expect(html).not.toContain("Typische Wellenhöhe");
  });

  it("shows a typical wave height with its label when one exists", () => {
    const html = renderToStaticMarkup(<SpotCard spot={spot({ typicalWaveHeightM: 1.2 })} />);
    expect(html).toContain("Typische Wellenhöhe");
    expect(html).toContain("1,2");
  });

  it("says in words whether the wind figure is typical or current", () => {
    expect(renderToStaticMarkup(<SpotCard spot={spot()} />)).toContain("Typischer Wind");

    const current = renderToStaticMarkup(<SpotCard spot={spot()} live={live("2026-09-14T12:00:00Z")} />);
    expect(current).toMatch(/Wind aktuell, Stand \d{2}:\d{2}/);
    expect(current).not.toContain("Typischer Wind");

    // No usable time: still "current", but no invented clock.
    expect(renderToStaticMarkup(<SpotCard spot={spot()} live={live(null)} />)).toContain("Wind aktuell:");
  });
});
