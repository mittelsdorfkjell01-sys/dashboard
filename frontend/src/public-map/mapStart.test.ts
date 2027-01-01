import { describe, expect, it } from "vitest";
import shell from "../../index.html?raw";
import { parseFieldUrlState } from "../weather-map/fieldUrlState";
import { overviewCamera, OVERVIEW_FRAME } from "./mapStart";
import { toCanvasZoom } from "./mapHelpers";
import { SATELLITE_IMAGERY_PAINT } from "../lib/mapLook";

type Start = (width: number, height: number, search: string) => { center: [number, number]; zoom: number };

/** Runs the boot-picture script of app.html off /map and returns its camera function. */
function inlineStart(): Start {
  // The script that defines __swdMapStart: from its opening tag to its closing one.
  const at = shell.indexOf("__swdMapStart");
  const open = shell.lastIndexOf("<script>", at);
  const close = shell.indexOf("</script>", at);
  if (at < 0 || open < 0 || close < 0) throw new Error("no boot-picture script in index.html");
  const poster = shell.slice(open + "<script>".length, close);
  const window = {} as { __swdMapStart?: Start };
  new Function("window", "location", "innerWidth", "innerHeight", poster)(window, { pathname: "/elsewhere", search: "" }, 0, 0);
  return window.__swdMapStart!;
}

describe("the start camera of /map (boot picture, 2026-12-31)", () => {
  const start = inlineStart();

  it.each([[390, 844], [360, 740], [430, 932], [768, 1024], [1280, 800], [1920, 1080], [2560, 1440]])(
    "the picture and the map open on the same overview at %i×%i",
    (width, height) => expect(start(width, height, "")).toEqual(overviewCamera(width, height)),
  );

  it("frames every European spot of 2026-12-31 on a phone", () => {
    const { center, zoom } = overviewCamera(390, 844);
    // Half the visible span in degrees of longitude at this zoom.
    const halfSpan = (390 / 2 / (512 * 2 ** zoom)) * 360;
    expect(center[0] - halfSpan).toBeLessThanOrEqual(OVERVIEW_FRAME.west);
    expect(center[0] + halfSpan).toBeGreaterThanOrEqual(OVERVIEW_FRAME.east);
  });

  it.each(["?lat=54&lon=10&z=7", "?lat=36.01&lon=-5.6&z=12.5", "?lat=99&lon=10&z=7", "?lat=54&lon=10", "?lat=54&lon=10&z=40"])(
    "a shared camera %s reads as the map reads it",
    (search) => {
      const parsed = parseFieldUrlState(search);
      expect(start(390, 844, search)).toEqual({ center: parsed.center, zoom: toCanvasZoom(parsed.zoom) });
    },
  );

  it("tones the picture like the satellite layer", () => {
    const tone = shell.match(/const TONE = \{ saturation: ([\d.]+), contrast: ([\d.]+), brightnessMin: ([\d.]+) \}/);
    expect(tone && tone.slice(1).map(Number)).toEqual([
      SATELLITE_IMAGERY_PAINT["raster-saturation"], SATELLITE_IMAGERY_PAINT["raster-contrast"], SATELLITE_IMAGERY_PAINT["raster-brightness-min"],
    ]);
  });
});
