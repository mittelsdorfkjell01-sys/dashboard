// Single source of truth for translating backend enum keys → German display
// labels. The keys mirror app/admin/constants.py (LEVELS, WATER_CHARACTERS,
// STYLES, FACILITY_KINDS); keep them in sync with the backend.

import type { FacilityKind } from "./api";
import { currentLocale } from "./i18n/locale";

export const LEVELS = ["beginner", "advanced", "expert", "competition"] as const;
export const BOTTOM_TYPES = ["sand", "rock", "reef", "mixed"] as const;
export const WATER_CHARACTERS = [
  "flach",
  "chop",
  "welle_klein",
  "welle_gross",
  "tiefes_wasser",
] as const;
export const STYLES = [
  "freeride",
  "freestyle",
  "big_air",
  "wave_riding",
  "wavekite",
] as const;
export const SPORTS = ["kitesurf", "windsurf", "wing", "surf"] as const;
export const WATER_TYPES = ["ocean", "sea", "lake", "lagoon"] as const;
export const WIND_DIRECTIONS = [
  "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
  "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
] as const;

const WIND_DIRECTION_LABELS: Record<string, string> = {
  N: "N", NNE: "NNO", NE: "NO", ENE: "ONO", E: "O", ESE: "OSO",
  SE: "SO", SSE: "SSO", S: "S", SSW: "SSW", SW: "SW", WSW: "WSW",
  W: "W", WNW: "WNW", NW: "NW", NNW: "NNW",
};
export const FACILITY_KINDS: FacilityKind[] = [
  "parking",
  "shower",
  "toilet",
  "changing",
  "food",
  "school",
];

export const LEVEL_LABELS: Record<string, string> = {
  beginner: "Anfänger",
  advanced: "Fortgeschritten",
  expert: "Experte",
  competition: "Wettkampf-Spot",
};

export const BOTTOM_TYPE_LABELS: Record<string, string> = {
  sand: "Sand",
  rock: "Fels",
  reef: "Riff",
  mixed: "Gemischt (nicht näher bestimmt)",
};

/** Convert legacy display labels in stored records to the API's enum keys. */
export function normalizeBottomTypes(values?: readonly string[] | null): string[] {
  const normalized: string[] = [];
  for (const value of values ?? []) {
    const candidate = value.trim().toLowerCase();
    const key = BOTTOM_TYPES.find(
      (type) => type === candidate || BOTTOM_TYPE_LABELS[type].toLowerCase() === candidate,
    ) ?? value;
    if (!normalized.includes(key)) normalized.push(key);
  }
  return normalized;
}

export const WATER_CHARACTER_LABELS: Record<string, string> = {
  flach: "Flachwasser",
  chop: "Chop / Kabbelwelle",
  welle_klein: "Kleine Welle",
  welle_gross: "Große Welle",
  tiefes_wasser: "Tiefes Wasser",
};

export const WATER_TYPE_LABELS: Record<string, string> = {
  ocean: "Offenes Meer",
  sea: "Geschütztes Meer",
  lake: "See",
  lagoon: "Lagune",
};

export const STYLE_LABELS: Record<string, string> = {
  freeride: "Freeride",
  freestyle: "Freestyle",
  big_air: "Big Air",
  wave_riding: "Wellenreiten",
  wavekite: "Wavekite",
};

export const FACILITY_LABELS: Record<FacilityKind, string> = {
  parking: "Parkplatz",
  shower: "Dusche",
  toilet: "Toilette",
  changing: "Umkleide",
  food: "Gastronomie",
  school: "Surfschule / Verleih",
};

export const SPORT_LABELS: Record<string, string> = {
  kitesurf: "Kitesurfen",
  windsurf: "Windsurfen",
  wing: "Wingfoilen",
  surf: "Surfen",
};

// Compact labels for the spot tiles, where space is tight and up to four sports
// share one line: "Wingfoilen" collapses to the common short form "Foil"; the
// rest keep their names. Only the cards use these — the full labels stay
// everywhere else (search picker, spot page, admin).
export const SPORT_LABELS_SHORT: Record<string, string> = {
  ...SPORT_LABELS,
  wing: "Foil",
};

// Admin roles (Sprint A). Keys stay 'admin'/'curator' in the backend; these are
// just the German display labels ("Moderator" is the operator-facing term).
export const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  curator: "Moderator",
};
export const roleLabel = (k?: string | null) => (k ? ROLE_LABELS[k] ?? k : "");

// Spot lifecycle status (Sprint B admin).
export const STATUS_LABELS: Record<string, string> = {
  draft: "Entwurf",
  published: "Veröffentlicht",
  archived: "Archiviert",
};
export const statusLabel = (k?: string | null) =>
  k ? STATUS_LABELS[k] ?? k : "";

// Readiness gap field keys → short German hints (Sprint B). Falls back to the
// raw key so an unmapped field is still legible.
export const GAP_LABELS: Record<string, string> = {
  water_type: "Gewässerart",
  bottom_type: "Untergrund",
  level: "Level",
  water_character: "Wasserart",
  "editorial.description": "Beschreibung",
  "editorial.usable_wind_directions": "Nutzbare Windrichtungen",
  "editorial.tide": "Gezeiten",
  usable_directions: "Belegte nutzbare Windrichtungen",
  facing: "Ausrichtung",
  active_v3_run: "Aktiver V3-Lauf",
  three_hour_daylight_personal_band_session: "3 Stunden Tageslicht im Personal Band",
  matching_active_v3_personal_band_variant: "Passende aktive V3-Personal-Band-Variante",
  sport_not_offered: "Kitesurfen nicht angeboten",
  climatology: "Klimatologie",
  image: "Titelbild",
  "content.level.beginner_mentioned_but_not_structured":
    "Text nennt Einsteiger, strukturiertes Level jedoch nicht",
  "content.description.known_geography_conflict":
    "Bestätigter Ortskonflikt im Beschreibungstext",
  "content.translation.description_en_missing": "Englische Beschreibung fehlt",
  "content.translation.safety_notice_en_missing": "Englischer Sicherheitshinweis fehlt",
};
export const gapLabel = (k: string) => GAP_LABELS[k] ?? k;
export const GAP_ANCHORS: Record<string, string> = {
  water_type: "f-water_type",
  bottom_type: "f-bottom_type",
  level: "f-level",
  water_character: "f-water_character",
  "editorial.description": "f-description",
  "content.translation.description_en_missing": "f-description-en",
  "content.translation.safety_notice_en_missing": "f-safety-notice-en",
  climatology: "f-operations",
  image: "f-hero",
};
export const gapAnchor = (k: string) => GAP_ANCHORS[k] ?? "f-operations";

// Audit action keys (spot_audit.action) → German verbs for the dashboard preview.
export const ACTION_LABELS: Record<string, string> = {
  create: "Angelegt",
  update: "Bearbeitet",
  publish: "Veröffentlicht",
  unpublish: "Offline genommen",
  archive: "Archiviert",
  image: "Bild geändert",
  override: "Wert überschrieben",
  revert: "Override entfernt",
};
export const actionLabel = (k?: string | null) =>
  k ? ACTION_LABELS[k] ?? k : "";

// Weather model choices for a region/spot (model_pref). Empty = auto-select by
// coordinates. Values are valid Open-Meteo ids (mirror app/live/models.py); the
// backend normalises "icon" → "icon_seamless". Each carries a short "when to use"
// hint shown in the help tooltip.
export interface ModelOption {
  value: string;
  label: string;
  hint: string;
}
export const MODEL_PREF_OPTIONS: ModelOption[] = [
  {
    value: "",
    label: "Automatisch (nach Koordinaten)",
    hint: "Das System wählt selbst das beste regionale Modell für die Position. Empfohlen im Zweifel.",
  },
  {
    value: "icon",
    label: "DWD ICON — automatisch D2/EU/global",
    hint: "DWD-Modellfamilie, die je nach Ort automatisch die beste ICON-Domain wählt. Gute Allround-Wahl in Europa.",
  },
  {
    value: "icon_d2",
    label: "DWD ICON-D2 — Mitteleuropa, ~2 km",
    hint: "Höchste Auflösung für DE/AT/CH/BeNeLux/Alpen. Beste Wahl für Küsten- und Lokaldetails in Mitteleuropa.",
  },
  {
    value: "icon_eu",
    label: "DWD ICON-EU — Europa, ~7 km",
    hint: "Ganz Europa in ~7 km. Nutzen, wenn der Spot außerhalb der ICON-D2-Domäne liegt.",
  },
  {
    value: "meteofrance_arome_france_hd",
    label: "Météo-France AROME — Frankreich, ~1,3 km",
    hint: "Feinste Auflösung für Frankreich und seine Küsten. Beste Wahl für französische Spots.",
  },
  {
    value: "gfs_seamless",
    label: "NOAA GFS — global",
    hint: "Globales US-Modell. Für Spots außerhalb Europas oder als unabhängiger Vergleich.",
  },
  {
    value: "ecmwf_ifs025",
    label: "ECMWF IFS — global, ~25 km",
    hint: "Globales ECMWF-Modell, oft sehr gute Qualität. Weltweit einsetzbar, gröber als die regionalen Modelle.",
  },
  {
    value: "best_match",
    label: "Open-Meteo Best-Match — Blend (Fallback)",
    hint: "Open-Meteos automatischer Blend über mehrere Modelle. Robuster Fallback überall.",
  },
];
export const modelPrefLabel = (v?: string | null) =>
  MODEL_PREF_OPTIONS.find((o) => o.value === (v ?? ""))?.label ?? v ?? "";

// English display labels for the public vocabulary. The German maps above stay
// the source and the admin's labels; the accessors below pick the reader's
// language (always German on /admin, see lib/i18n/locale.ts).
const EN_LABELS = {
  level: { beginner: "Beginner", advanced: "Advanced", expert: "Expert", competition: "Competition spot" },
  bottom: { sand: "Sand", rock: "Rock", reef: "Reef", mixed: "Mixed (not specified)" },
  waterCharacter: {
    flach: "Flat water",
    chop: "Chop",
    welle_klein: "Small waves",
    welle_gross: "Big waves",
    tiefes_wasser: "Deep water",
  },
  waterType: { ocean: "Open ocean", sea: "Sheltered sea", lake: "Lake", lagoon: "Lagoon" },
  style: { freeride: "Freeride", freestyle: "Freestyle", big_air: "Big air", wave_riding: "Wave riding", wavekite: "Wavekite" },
  facility: {
    parking: "Parking",
    shower: "Shower",
    toilet: "Toilet",
    changing: "Changing room",
    food: "Food & drink",
    school: "Surf school / rental",
  } as Record<string, string>,
  sport: { kitesurf: "Kitesurfing", windsurf: "Windsurfing", wing: "Wing foiling", surf: "Surfing" },
  sportShort: { kitesurf: "Kitesurfing", windsurf: "Windsurfing", wing: "Foil", surf: "Surfing" },
} satisfies Record<string, Record<string, string>>;

/** Label for `k` in the reader's language; unknown keys stay legible as-is. */
function localized(german: Record<string, string>, english: Record<string, string>, k: string): string {
  const map = currentLocale() === "en" ? english : german;
  return map[k] ?? german[k] ?? k;
}

export const levelLabel = (k?: string | null) => (k ? localized(LEVEL_LABELS, EN_LABELS.level, k) : "");
export const waterCharacterLabel = (k?: string | null) =>
  k ? localized(WATER_CHARACTER_LABELS, EN_LABELS.waterCharacter, k) : "";
export const waterTypeLabel = (k?: string | null) =>
  k ? localized(WATER_TYPE_LABELS, EN_LABELS.waterType, k) : "";
export const bottomTypeLabel = (k?: string | null) =>
  k ? localized(BOTTOM_TYPE_LABELS, EN_LABELS.bottom, k) : "";
// English compass points are the keys themselves (N, NNE, NE …).
export const windDirectionLabel = (k?: string | null) =>
  k ? (currentLocale() === "en" ? k : WIND_DIRECTION_LABELS[k] ?? k) : "";
export const styleLabel = (k: string) => localized(STYLE_LABELS, EN_LABELS.style, k);
export const facilityLabel = (k: FacilityKind) => localized(FACILITY_LABELS, EN_LABELS.facility, k);
export const sportLabel = (k: string) => localized(SPORT_LABELS, EN_LABELS.sport, k);
export const sportLabelShort = (k: string) => localized(SPORT_LABELS_SHORT, EN_LABELS.sportShort, k);

export const styleList = (styles?: string[] | null) =>
  (styles ?? []).map(styleLabel).join(", ");
