import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LandingFilters, { EMPTY_LANDING_FILTERS, landingSelection } from "../LandingFilters";
import LandingSortControl from "../LandingSort";

const noop = () => {};

describe("landingSelection", () => {
  it("sends only the groups that are set", () => {
    expect(landingSelection(EMPTY_LANDING_FILTERS)).toEqual({});
    expect(landingSelection({ ...EMPTY_LANDING_FILTERS, classification: "world_class", style: "wave_riding" })).toEqual({
      classification: "world_class",
      style: "wave_riding",
    });
  });
});

describe("LandingFilters trigger", () => {
  const render = (values = EMPTY_LANDING_FILTERS) =>
    renderToStaticMarkup(
      <LandingFilters
        values={values}
        onChange={noop}
        resultCount={null}
        showPersonalization={false}
        ignorePersonalization={false}
        onIgnorePersonalization={noop}
        onReset={noop}
      />,
    );

  it("shows no badge without filters", () => {
    const html = render();
    expect(html).toContain('aria-label="Filter"');
    expect(html).not.toMatch(/rounded-full bg-ink[^>]*>\d/);
  });

  it("counts the set groups in its badge, order excluded", () => {
    const html = render({ sport: "kitesurf", level: "", classification: "worth_trip", style: "wave_riding" });
    expect(html).toMatch(/rounded-full bg-ink[^>]*>3</);
  });
});

describe("LandingSortControl", () => {
  it("rests as a quiet label that names the current order", () => {
    const html = renderToStaticMarkup(<LandingSortControl value="az" onChange={noop} />);
    expect(html).toContain('aria-label="Reihenfolge: A–Z, ändern"');
    expect(html).toContain("A–Z");
    expect(html).not.toContain("Empfohlen");
  });
});
