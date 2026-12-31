import { useEffect, useState } from "react";
import { t } from "i18next";
import { intlLocale } from "../lib/i18n/locale";
import { waveValue, windValue, type WaveUnit, type WindUnit } from "../lib/units";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import type { TileHour } from "./ForecastTile";

/** Scrubbing the clock says nothing until it rests this long. */
const SETTLE_MS = 600;

/**
 * The screen reader's line about the map (option 40, 2026-12-29), e.g.
 * „Windkarte, 14 Uhr, 18 Knoten am gewählten Punkt“: the map, the hour
 * shown and — with a place chosen — its value in the user's unit. Said
 * politely once the clock rests, not on every hour scrubbed past.
 */
export function useMapAnnouncement({ mode, fieldAt, hours, spotName, windUnit, waveUnit }: {
  mode: ExplorerMode;
  fieldAt?: number;
  hours?: Map<number, TileHour>;
  /** The chosen spot's name; a tapped point when null with hours. */
  spotName?: string;
  windUnit: WindUnit;
  waveUnit: WaveUnit;
}): string {
  const [said, setSaid] = useState("");
  const line = announcementFor({ mode, fieldAt, hours, spotName, windUnit, waveUnit });
  useEffect(() => {
    const timer = window.setTimeout(() => setSaid(line), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [line]);
  return said;
}

export function announcementFor({ mode, fieldAt, hours, spotName, windUnit, waveUnit }: Parameters<typeof useMapAnnouncement>[0]): string {
  if (mode === "spots") return t("map.spotMap");
  const map = mode === "waves" ? t("map.waveMap") : t("map.windMap");
  if (fieldAt === undefined) return map;
  // German says "14 Uhr" from the hour alone; English (en-GB) would say a bare
  // "20", so it gets the minutes too: "20:00" / "8:00 PM".
  const locale = intlLocale();
  const time = new Intl.DateTimeFormat(locale, {
    weekday: fieldAt - Date.now() > 20 * 3_600_000 ? "long" : undefined,
    hour: "numeric",
    minute: locale.startsWith("de") ? undefined : "2-digit",
  }).format(fieldAt);
  const hour = hours?.get(fieldAt);
  const place = spotName ? t("map.announceAtSpot", { name: spotName }) : t("map.announceAtPoint");
  if (mode === "wind" && hour?.wind != null) return t("map.announce", { map, time, value: `${windValue(hour.wind, windUnit)} ${t(`map.unitSpoken.${windUnit}`)}`, place });
  if (mode === "waves" && hour?.wave != null) return t("map.announce", { map, time, value: `${waveValue(hour.wave, waveUnit)} ${t(`map.unitSpoken.${waveUnit}`)}`, place });
  return t("map.announceHour", { map, time });
}
