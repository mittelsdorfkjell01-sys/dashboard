import { MapIcon, WaveIcon, WindIcon } from "../lib/icons";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import { t } from "i18next";

/**
 * The map's three modes, offered by the toggle in the map island
 * (components/map/MapIsland, since 2026-12-20; before that a tray centred at
 * the top edge). Each mode carries icon and word; the icon shows from 640px.
 */
export const MODES: Array<{ id: ExplorerMode; label: () => string; Icon: typeof WindIcon }> = [
  { id: "spots", label: () => "Spots", Icon: MapIcon },
  { id: "wind", label: () => "Wind", Icon: WindIcon },
  { id: "waves", label: () => t("map.waves"), Icon: WaveIcon },
];
