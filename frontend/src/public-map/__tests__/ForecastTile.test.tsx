import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ForecastTile, { type TileHour } from "../ForecastTile";

vi.mock("react-router-dom", () => ({
  Link: ({ to, children, ...props }: React.PropsWithChildren<{ to: string }>) => (
    <a href={to} {...props}>{children}</a>
  ),
}));

const HOUR = 3_600_000;
const start = Date.UTC(2026, 11, 23, 0);
const hours = Array.from({ length: 6 }, (_, i) => start + i * HOUR);

function render(forecast: Map<number, TileHour>, focus: "wind" | "wave") {
  return renderToStaticMarkup(
    <ForecastTile hours={hours} value={hours[0]} nowAt={hours[0]} onChange={() => {}} forecast={forecast} windUnit="kn" waveUnit="m" focus={focus} />,
  );
}

const reading = (wind: number | null, wave: number | null): TileHour => ({ wind, gust: null, windFrom: 270, wave, period: null, waveFrom: wave == null ? null : 290 });

describe("ForecastTile", () => {
  it("draws the sea's bars on the wave map", () => {
    const forecast = new Map(hours.map((at) => [at, reading(14, 1.2)]));
    expect(render(forecast, "wave")).toContain("swd-pm-strip-sea");
  });

  it("falls back to the wind's bars when the waves all lie off the clock", () => {
    // An expired wave field: wave hours exist, but none on this clock.
    const forecast = new Map<number, TileHour>(hours.map((at) => [at, reading(14, null)]));
    forecast.set(start - 30 * 24 * HOUR, reading(null, 1.5));
    const html = render(forecast, "wave");
    expect(html).not.toContain("swd-pm-strip-sea");
    expect(html).toContain(">14<");
  });
});
