import { useEffect, useState } from "react";
import { windColor } from "../../lib/windScale";
import { windValue, type WindUnit } from "../../lib/units";

export const METEOGRAM_COLUMN_WIDTH = 25;
export const METEOGRAM_BAR_WIDTH = 22;
export const METEOGRAM_WIND_BASE_HEIGHT = 15;
export const METEOGRAM_WIND_HEIGHT = 72;
export const METEOGRAM_MOBILE_WIND_HEIGHT = 64;
export const METEOGRAM_WIND_HEADROOM = 8;

const MOBILE_QUERY = "(max-width: 639.98px)";

/** Keeps every consumer on the same responsive bar height as Spot-Daten. */
export function useMeteogramWindHeight(): number {
  const [height, setHeight] = useState(() => (
    typeof window !== "undefined" && window.matchMedia(MOBILE_QUERY).matches
      ? METEOGRAM_MOBILE_WIND_HEIGHT
      : METEOGRAM_WIND_HEIGHT
  ));
  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY);
    const update = () => setHeight(query.matches ? METEOGRAM_MOBILE_WIND_HEIGHT : METEOGRAM_WIND_HEIGHT);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return height;
}

function fade(hex: string, alpha = 0.45): string {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!match) return hex;
  const [red, green, blue] = [match[1], match[2], match[3]].map((part) => parseInt(part, 16));
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/** The full-size wind/gust bar shared by the Spot-Daten meteogram and map sheet. */
export default function MeteogramWindBar({
  wind,
  gust,
  maximum,
  windUnit,
  proportionalHeight = METEOGRAM_WIND_HEIGHT,
  gustTone = "wind",
  gustStyle = "bar",
}: {
  wind: number;
  gust?: number | null;
  maximum: number;
  windUnit: WindUnit;
  proportionalHeight?: number;
  /** Hue of the translucent gust bar behind: the wind's own colour (map
   *  sheet) or the gust's colour on the wind scale (Spot-Daten, 2026-11-24),
   *  so a gusty hour shows both strengths at once. */
  gustTone?: "wind" | "gust";
  /** "bar": translucent full bar behind (map sheet). "cap" (Spot-Daten,
   *  2026-12-18): a cap at gust height on a thin stem, the gust figure in
   *  grey above it — see MeteogramGustCap. */
  gustStyle?: "bar" | "cap";
}) {
  const safeMaximum = Math.max(maximum, 5);
  const gustValue = Math.max(gust ?? wind, wind);
  const windHeight = METEOGRAM_WIND_BASE_HEIGHT + (wind / safeMaximum) * proportionalHeight;
  const gustHeight = METEOGRAM_WIND_BASE_HEIGHT + (gustValue / safeMaximum) * proportionalHeight;
  if (gustStyle === "cap") {
    return <MeteogramGustCap wind={wind} gust={gust} windHeight={windHeight} gustHeight={gustHeight} windUnit={windUnit} />;
  }
  const showGust = gustValue > wind + 0.5 && gustHeight - windHeight >= 14;

  return (
    <span
      data-wind-bar="gust"
      className="relative rounded-[5px]"
      style={{ width: METEOGRAM_BAR_WIDTH, height: gustHeight, background: fade(windColor(gustTone === "gust" ? gustValue : wind)) }}
    >
      {showGust && <BarValue>{windValue(gustValue, windUnit)}</BarValue>}
      <span
        data-wind-bar="wind"
        className="absolute inset-x-0 bottom-0 rounded-[5px]"
        style={{ height: windHeight, background: windColor(wind) }}
      >
        <BarValue>{windValue(wind, windUnit)}</BarValue>
      </span>
    </span>
  );
}

/** Room above the tallest cap for the gust figure. */
export const METEOGRAM_GUST_LABEL_HEIGHT = 14;
// The cap never sits closer than this above the wind bar, so a gust of a
// knot or two still shows (chosen 2026-12-18, "immer sichtbar, Zahl außen").
const CAP_MIN_LIFT = 3;
const CAP_HEIGHT = 4;

/**
 * Spot-Daten gust (2026-12-18, Variante 3 "Böenkappe" + Regel R2): the wind
 * bar stays the only filled shape; the gust is a short cap at its height in
 * the gust's scale colour, joined to the wind bar by a thin stem, with the
 * gust figure in grey above. Every gust that reads as a different number
 * shows — however small — and always at the same place, above the cap. No
 * gust (missing, or equal to the wind) draws nothing.
 */
function MeteogramGustCap({
  wind,
  gust,
  windHeight,
  gustHeight,
  windUnit,
}: {
  wind: number;
  gust?: number | null;
  windHeight: number;
  gustHeight: number;
  windUnit: WindUnit;
}) {
  const gustLabel = gust == null ? null : windValue(gust, windUnit);
  const showGust = gust != null && gust > wind && gustLabel !== windValue(wind, windUnit);
  const capTop = showGust ? Math.max(gustHeight, windHeight + CAP_MIN_LIFT + CAP_HEIGHT) : windHeight;
  const tone = showGust ? windColor(gust) : undefined;

  return (
    <span
      data-wind-bar="gust"
      data-gust-style="cap"
      className="relative"
      style={{ width: METEOGRAM_BAR_WIDTH, height: capTop }}
    >
      {showGust && (
        <>
          <span
            aria-hidden="true"
            className="absolute w-0.5"
            style={{ left: METEOGRAM_BAR_WIDTH / 2 - 1, bottom: windHeight, height: Math.max(0, capTop - CAP_HEIGHT - windHeight), background: fade(tone!, 0.6) }}
          />
          <span
            aria-hidden="true"
            className="absolute inset-x-[3px] rounded-[2px]"
            style={{ bottom: capTop - CAP_HEIGHT, height: CAP_HEIGHT, background: tone }}
          />
          <span
            data-gust-value
            className="pointer-events-none absolute inset-x-[-4px] text-center font-semibold leading-none text-muted"
            style={{ bottom: capTop + 3, fontSize: 10 }}
          >
            {gustLabel}
          </span>
        </>
      )}
      <span
        data-wind-bar="wind"
        className="absolute inset-x-0 bottom-0 rounded-[5px]"
        style={{ height: windHeight, background: windColor(wind) }}
      >
        <BarValue>{windValue(wind, windUnit)}</BarValue>
      </span>
    </span>
  );
}

function BarValue({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="pointer-events-none absolute inset-x-0 top-0.5 text-center leading-none text-white"
      style={{ fontSize: 10 }}
    >
      {children}
    </span>
  );
}
