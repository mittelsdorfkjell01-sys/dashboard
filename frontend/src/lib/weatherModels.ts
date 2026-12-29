/**
 * Public names of the weather models behind the forecast consensus, keyed by
 * their Open-Meteo id (mirror app/weather/catalog.py). Shown in the Daten
 * page's model spread so riders can see which model says what. Names and
 * institutes are proper nouns and stay the same in every language; the
 * resolutions are those documented in the backend catalogue.
 */
export type WeatherModelInfo = { name: string; source: string };

const MODELS: Record<string, WeatherModelInfo> = {
  icon_d2: { name: "ICON-D2", source: "DWD · 2 km" },
  icon_eu: { name: "ICON-EU", source: "DWD · 7 km" },
  icon_global: { name: "ICON Global", source: "DWD · global" },
  icon_seamless: { name: "ICON", source: "DWD" },
  meteofrance_arome_france_hd: { name: "AROME", source: "Météo-France · 1,5 km" },
  meteofrance_arpege_europe: { name: "ARPEGE", source: "Météo-France · 11 km" },
  meteoswiss_icon_ch1: { name: "ICON-CH1", source: "MeteoSchweiz · 1 km" },
  meteoswiss_icon_ch2: { name: "ICON-CH2", source: "MeteoSchweiz · 2 km" },
  geosphere_arome_austria: { name: "AROME Austria", source: "GeoSphere · 2,5 km" },
  italia_meteo_arpae_icon_2i: { name: "ICON-2I", source: "ARPAE · 2 km" },
  ukmo_uk_deterministic_2km: { name: "UKV", source: "Met Office · 2 km" },
  knmi_harmonie_arome_netherlands: { name: "HARMONIE NL", source: "KNMI" },
  knmi_harmonie_arome_europe: { name: "HARMONIE EU", source: "KNMI" },
  dmi_harmonie_arome_europe: { name: "HARMONIE DMI", source: "DMI" },
  ecmwf_ifs: { name: "ECMWF IFS", source: "ECMWF · global" },
  ecmwf_ifs025: { name: "ECMWF IFS", source: "ECMWF · global" },
  ncep_gfs_global: { name: "GFS", source: "NOAA · global" },
  gfs_seamless: { name: "GFS", source: "NOAA · global" },
};

/** Display name and source of a model; an unknown id shows as itself. */
export function weatherModelInfo(id: string): WeatherModelInfo {
  return MODELS[id] ?? { name: id, source: "" };
}
