import type { ForecastSummaryRead, WeatherProvenance } from "./api";
import { bottomTypeLabel } from "./labels";
import { DEFAULT_UNITS, formatTemp, type TempUnit } from "./units";
import type { Spot } from "./types";
import { intlLocale, pick } from "./i18n/locale";

export type SpotConditionHint = {
  id: "safety" | "forecast-wind" | "temperature" | "bottom";
  kind: "safety" | "wind" | "temperature" | "bottom";
  sentence: string;
  /** Stable source id; `sourceLabel` is its text in the reader's language. */
  source: HintSource;
  sourceLabel: string;
  timing?: string;
  sourceUrl?: string;
};

export type HintSource = "editorial" | "forecast" | "profile";

function sourceLabel(source: HintSource): string {
  switch (source) {
    case "editorial":
      return pick("Redaktioneller Sicherheitshinweis", "Editorial safety notice");
    case "forecast":
      return pick("Vorhersage", "Forecast");
    case "profile":
      return pick("Geprüftes Spotprofil", "Reviewed spot profile");
  }
}

const COMPASS_NAMES_EN = [
  "the north", "the north-north-east", "the north-east", "the east-north-east",
  "the east", "the east-south-east", "the south-east", "the south-south-east",
  "the south", "the south-south-west", "the south-west", "the west-south-west",
  "the west", "the west-north-west", "the north-west", "the north-north-west",
] as const;

const COMPASS_NAMES = [
  "Norden", "Nordnordosten", "Nordosten", "Ostnordosten",
  "Osten", "Ostsüdosten", "Südosten", "Südsüdosten",
  "Süden", "Südsüdwesten", "Südwesten", "Westsüdwesten",
  "Westen", "Westnordwesten", "Nordwesten", "Nordnordwesten",
] as const;

const finiteDirection = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 360;

export function directionName(degrees: number): string {
  const index = Math.round(degrees / 22.5) % 16;
  return pick<string>(COMPASS_NAMES[index], COMPASS_NAMES_EN[index]);
}

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function instantLabel(value: string, timezone: string) {
  const date = validDate(value);
  if (!date) return null;
  try {
    return new Intl.DateTimeFormat(intlLocale(), {
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
      timeZoneName: "short",
    }).format(date);
  } catch {
    return null;
  }
}

function provenanceTiming(provenance: WeatherProvenance | null | undefined) {
  if (!provenance?.valid_at || !provenance.captured_at) return null;
  const valid = instantLabel(provenance.valid_at, provenance.spot_timezone);
  const captured = instantLabel(provenance.captured_at, provenance.spot_timezone);
  return valid && captured ? pick(`Gültig: ${valid} · Stand: ${captured}`, `Valid: ${valid} · Issued: ${captured}`) : null;
}

function usableForecast(provenance: WeatherProvenance | null | undefined) {
  return Boolean(
    provenance &&
      provenance.source_type === "forecast" &&
      provenance.observation_type === "forecast" &&
      provenance.stale === false &&
      provenance.availability === "available" &&
      provenance.valid_at &&
      provenance.captured_at,
  );
}

function temperatureSentence(air: number | null, water: number | null, unit: TempUnit) {
  // Values arrive in the canonical °C and are formatted into the visitor's
  // chosen unit here, so this sentence agrees with every other temperature on
  // the page instead of always printing Celsius.
  const read = (value: number) => formatTemp(value, unit);
  const airWord = pick("Luft", "Air");
  const waterWord = pick("Wasser", "Water");
  if (air != null && water != null) {
    return `${airWord} ${read(air)} · ${waterWord} ${read(water)}`;
  }
  if (air != null) return `${airWord} ${read(air)}`;
  if (water != null) return `${waterWord} ${read(water)}`;
  return null;
}

const bottomWord = () => pick("Untergrund", "Bottom");
const joinAnd = (labels: string[]) => labels.join(pick(" und ", " and "));

function bottomSentence(values: string[]) {
  const labels = values.map(bottomTypeLabel).filter(Boolean);
  return labels.length ? `${bottomWord()}: ${joinAnd(labels)}` : null;
}

/** Build factual, independently sourced hints. Missing, stale or unreviewed
 * inputs disappear; the editorial ``facingDeg`` value is intentionally never
 * consulted for coastal classification. */
export function buildSpotConditionHints(
  spot: Spot,
  forecast: ForecastSummaryRead | null | undefined,
  /** Display unit for the temperature chip; defaults to the canonical °C so
   *  callers outside a PrefsProvider (tests, isolated renders) keep working. */
  tempUnit: TempUnit = DEFAULT_UNITS.temp,
): SpotConditionHint[] {
  const hints: SpotConditionHint[] = [];
  if (spot.safetyNotice?.trim()) {
    hints.push({
      id: "safety",
      kind: "safety",
      sentence: spot.safetyNotice.trim(),
      source: "editorial",
      sourceLabel: sourceLabel("editorial"),
    });
  }
  const hour = forecast?.hour;
  const provenance = hour?.provenance;
  const normal = hour?.coastal_normal_deg;
  const reviewed = validDate(hour?.coastal_profile_reviewed_at);
  const profileSuitable =
    reviewed != null &&
    finiteDirection(normal) &&
    ["coastal", "extended", "advanced"].includes(hour?.quality_tier ?? "");
  const dynamicUsable = hour?.stale !== true && usableForecast(provenance);
  const direction = hour?.dir;

  if (
    dynamicUsable &&
    profileSuitable &&
    finiteDirection(direction) &&
    hour?.coastal_classification === "offshore"
  ) {
    hints.push({
      id: "forecast-wind",
      kind: "wind",
      sentence: pick(
        `Voraussichtlich ablandiger Wind – der Wind kommt aus ${directionName(direction)}.`,
        `Offshore wind expected – the wind is coming from ${directionName(direction)}.`,
      ),
      source: "forecast",
      sourceLabel: sourceLabel("forecast"),
      timing: provenanceTiming(provenance) ?? undefined,
    });
  }

  const air = dynamicUsable && Number.isFinite(hour?.air) ? hour!.air : null;
  const water = dynamicUsable && Number.isFinite(hour?.sst) ? hour!.sst : null;
  const sentence = temperatureSentence(air, water, tempUnit);
  const timing = provenanceTiming(provenance);
  if (sentence && timing) {
    hints.push({ id: "temperature", kind: "temperature", sentence, source: "forecast", sourceLabel: sourceLabel("forecast"), timing });
  }

  const bottom = bottomSentence(spot.bottomType ?? []);
  if (bottom) {
    hints.push({ id: "bottom", kind: "bottom", sentence: bottom, source: "profile", sourceLabel: sourceLabel("profile") });
  }
  return hints;
}

/** One cell of the safety card's foot: a bare label and value.
 *
 * Separate from :func:`buildSpotConditionHints` on purpose. The hints are
 * *sentences* — they carry a source and read as prose. These are the three
 * plain readings the card ends on (air, water, bottom), each in its own cell,
 * so they need the values apart rather than joined into one line. The gating
 * is the same: a forecast reading only counts when the provenance says it is
 * fresh, available and genuinely a forecast.
 */
export type SpotFactCell = { id: "air" | "water" | "bottom"; label: string; value: string };

export function buildSpotFactCells(
  spot: Spot,
  forecast: ForecastSummaryRead | null | undefined,
  tempUnit: TempUnit = DEFAULT_UNITS.temp,
): SpotFactCell[] {
  const cells: SpotFactCell[] = [];
  const hour = forecast?.hour;
  const provenance = hour?.provenance;
  const usable =
    hour?.stale !== true && usableForecast(provenance) && provenanceTiming(provenance) !== null;

  if (usable && Number.isFinite(hour?.air)) {
    cells.push({ id: "air", label: pick("Luft", "Air"), value: formatTemp(hour!.air as number, tempUnit) });
  }
  if (usable && Number.isFinite(hour?.sst)) {
    cells.push({ id: "water", label: pick("Wasser", "Water"), value: formatTemp(hour!.sst as number, tempUnit) });
  }

  const labels = (spot.bottomType ?? []).map(bottomTypeLabel).filter(Boolean);
  if (labels.length) {
    cells.push({ id: "bottom", label: bottomWord(), value: joinAnd(labels) });
  }
  return cells;
}
