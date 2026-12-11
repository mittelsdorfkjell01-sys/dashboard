import { t } from "i18next";
import type { ForecastSummaryRead } from "../lib/api";
import { useOptionalUnits } from "../context/PrefsContext";
import { tempValue, waveValue, windValue, WAVE_UNIT_SUFFIX, WIND_UNIT_SUFFIX } from "../lib/units";
import { headlineWaveM, headlineWavePeriodS } from "../lib/waveReading";
import { usableForecast } from "../lib/spotConditionHints";
import { dateTimeFormat } from "../lib/intlFormat";
import { currentLocale, intlLocale } from "../lib/i18n/locale";
import { COMPASS_16 } from "../lib/directionSnapshot";

const COMPASS_16_EN = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"] as const;

const finite = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

function compass(degrees: number): string {
  const index = Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16;
  return (currentLocale() === "en" ? COMPASS_16_EN : COMPASS_16)[index];
}

function hourLabel(time: string, timeZone: string): string | null {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return null;
  try {
    return dateTimeFormat(intlLocale(), { hour: "2-digit", minute: "2-digit", timeZone }).format(date);
  } catch {
    return null;
  }
}

/**
 * The current hour's readings as one quiet line over the Info tab's locator
 * map (Variante A, chosen 2026-12-10): "Jetzt · 19:00 — 18 kn NW · Böen 24 kn
 * · Welle 0,8 m · 5 s · Wasser 9°". Values only — no grading, no colour
 * (Inform, not prescribe). Wind leads by size. Same forecast call as the
 * map's rose, same usability rule as the safety tile's readings, so a stale
 * or non-forecast hour shows nothing rather than an old number. Units follow
 * the visitor's preferences.
 */
export default function SpotLiveReadings({
  forecast,
  className = "",
}: {
  forecast?: ForecastSummaryRead | null;
  className?: string;
}) {
  const units = useOptionalUnits();
  const hour = forecast?.hour;
  if (!hour || hour.stale === true || !usableForecast(hour.provenance)) return null;

  const wave = headlineWaveM(hour);
  const period = headlineWavePeriodS(hour);
  const hasWind = finite(hour.wind);
  if (!hasWind && !finite(wave) && !finite(hour.sst)) return null;

  const time = forecast?.timezone ? hourLabel(hour.time, forecast.timezone) : null;
  const strong = "font-figures font-semibold tabular-nums text-ink";

  return (
    <div
      role="group"
      aria-label={t("spot.live.label")}
      className={`flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1 text-ui text-ink-soft ${className}`}
    >
      {time && (
        <span className="text-micro font-medium uppercase tracking-caps text-muted">
          {t("spot.live.now", { time })}
        </span>
      )}
      {hasWind && (
        <span className="whitespace-nowrap text-ink">
          <span className="font-figures text-lead font-bold tabular-nums">{windValue(hour.wind as number, units.wind)}</span>{" "}
          {WIND_UNIT_SUFFIX[units.wind]}
          {finite(hour.dir) && <>{" "}<span className="text-muted">{compass(hour.dir)}</span></>}
        </span>
      )}
      {hasWind && finite(hour.gust) && (
        <span className="whitespace-nowrap">
          {t("spot.live.gust")} <span className={strong}>{windValue(hour.gust, units.wind)}</span> {WIND_UNIT_SUFFIX[units.wind]}
        </span>
      )}
      {finite(wave) && (
        <span className="whitespace-nowrap">
          {t("spot.live.wave")} <span className={strong}>{waveValue(wave, units.wave)}</span> {WAVE_UNIT_SUFFIX[units.wave]}
          {finite(period) && (
            <>
              {" · "}
              <span className={strong}>{Math.round(period)}</span> s
            </>
          )}
        </span>
      )}
      {finite(hour.sst) && (
        <span className="whitespace-nowrap">
          {t("spot.live.water")} <span className={strong}>{tempValue(hour.sst, units.temp)}</span>°
        </span>
      )}
    </div>
  );
}
