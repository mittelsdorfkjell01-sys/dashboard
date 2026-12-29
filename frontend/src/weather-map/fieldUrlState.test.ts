import { describe, expect, it, vi } from "vitest";
import { fieldUrlSearch, parseFieldUrlState, updateFieldUrl, windMapHref, type FieldUrlState } from "./fieldUrlState";

describe("weather field URL state", () => {
  it("keeps the shared camera while switching into wind mode", () => {
    const search = fieldUrlSearch("?lat=54&lon=10&z=6", { mode: "wind", validAt: "2026-10-03T12:00:00Z", model: "icon-eu", display: "arrows", layer: "gust" });
    const state = parseFieldUrlState(search);
    expect(state).toMatchObject({ mode: "wind", center: [10, 54], zoom: 6, model: "icon-eu", display: "arrows", layer: "gust" });
  });

  it("rejects invalid camera values without losing mode", () => {
    const state = parseFieldUrlState("?mode=wind&lat=999&lon=nope&z=40");
    expect(state.mode).toBe("wind");
    expect(state.center).toEqual([9.3, 48.5]);
    expect(state.zoom).toBe(3.5);
  });

  it("restores a shared wave-map link", () => {
    const state = parseFieldUrlState("?mode=waves&lat=48&lon=-5&z=5");
    expect(state.mode).toBe("waves");
    expect(state.layer).toBe("waves");
    expect(state.center).toEqual([-5, 48]);
  });

  it("frames a wind-only map link for the spot and results entries", () => {
    const href = windMapHref([8.68, 50.11], 11, { toggle: false });
    const search = href.slice(href.indexOf("?"));
    const query = new URLSearchParams(search);

    expect(href.startsWith("/map?")).toBe(true);
    expect(query.get("mode")).toBe("wind");
    expect(query.get("toggle")).toBe("0");
    expect(parseFieldUrlState(search)).toMatchObject({ mode: "wind", center: [8.68, 50.11], zoom: 11 });
  });

  it("removes a manual model when automatic coverage selection is restored", () => {
    const search = fieldUrlSearch("?mode=wind&model=icon-d2&lat=50.11&lon=8.68&z=6", { model: undefined });
    const state = parseFieldUrlState(search);

    expect(new URLSearchParams(search).has("model")).toBe(false);
    expect(state.model).toBeUndefined();
  });

  it("keeps React Router's entry state when the camera is written to the URL", () => {
    // Writing null made the map's history entry look like a fresh tab: its
    // back arrow then fell back to the start page (2026-12-10).
    const routerState = { usr: null, key: "map-entry", idx: 3 };
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      location: { pathname: "/map", search: "?mode=spots", hash: "" },
      history: { state: routerState, replaceState, pushState: vi.fn() },
    });
    try {
      updateFieldUrl({ mode: "wind", center: [10, 54], zoom: 6 });
      expect(replaceState).toHaveBeenCalledWith(routerState, "", expect.stringContaining("mode=wind"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the view and the choice in the link (option 36)", () => {
  const states = [
    { ground: "seafloor", pitch: 55, bearing: -30 },
    { ground: "satellite", globe: true },
    { ground: "seafloor", depths: true, spot: "spot-a" },
    { mode: "wind", point: [10.25, 54.5] },
    { mode: "waves", spot: "spot-b", globe: true },
    { ground: "seafloor", pitch: 20, bearing: 170, depths: true },
    { mode: "wind", ground: "seafloor", pitch: 64.5, point: [-3.5, 43.4] },
    { bearing: -179 },
    { mode: "spots", spot: "spot-c", ground: "seafloor" },
    { mode: "waves", depths: true, point: [5, 60] },
  ] as const;

  it.each(states.map((state, index) => [index, state] as const))("state %i comes back unchanged", (_index, state) => {
    const search = fieldUrlSearch("?mode=spots&lat=54&lon=10&z=9", state as Partial<FieldUrlState>);
    const back = parseFieldUrlState(search);
    for (const [key, value] of Object.entries(state)) expect(back[key as keyof FieldUrlState]).toEqual(value);
  });

  it("keeps the start view out of the link", () => {
    const search = fieldUrlSearch("?mode=spots", { ground: "satellite", globe: false, depths: false, pitch: 0, bearing: 0 });
    expect(search).not.toMatch(/ground=|globe=|depths=|pitch=|bearing=|spot=|pt=/);
  });

  it("holds one choice: a spot replaces a point", () => {
    const search = fieldUrlSearch("?mode=wind&pt=54.5,10.25", { spot: "spot-a" });
    expect(parseFieldUrlState(search).point).toBeUndefined();
    expect(parseFieldUrlState(search).spot).toBe("spot-a");
  });
});
