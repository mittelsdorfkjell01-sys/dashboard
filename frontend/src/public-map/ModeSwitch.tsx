import { useRef } from "react";
import { MapIcon, WaveIcon, WindIcon } from "../lib/icons";
import { useStretchIndicator } from "../lib/useStretchIndicator";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import { t } from "i18next";

const MODES: Array<{ mode: ExplorerMode; label: string; Icon: typeof WindIcon }> = [
  { mode: "spots", label: "Spots", Icon: MapIcon },
  { mode: "wind", label: "Wind", Icon: WindIcon },
  { mode: "waves", get label() { return t("map.waves"); }, Icon: WaveIcon },
];

const ALL_MODES: ExplorerMode[] = ["spots", "wind", "waves"];

/**
 * The map's one mode switch, centred at the top edge. Since 2026-11-25 it is
 * the site's one toggle design ("2 · Ganz rund"): a round tray floating on
 * the map, the chosen mode on a white pill that stretches over to a new
 * choice ("B · Dehnen"). Each mode carries icon and word.
 *
 * `modes` narrows the choice: a map opened from a spot (`toggle=0`) offers
 * only Wind and Wellen (2026-11-25).
 */
export default function ModeSwitch({
  mode,
  onMode,
  modes = ALL_MODES,
}: {
  mode: ExplorerMode;
  onMode: (mode: ExplorerMode) => void;
  modes?: ExplorerMode[];
}) {
  const options = MODES.filter((option) => modes.includes(option.mode));
  const trayRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  useStretchIndicator(trayRef, pillRef, mode);

  return (
    <div ref={trayRef} className="swd-pm-modeswitch" role="group" aria-label={t("map.mode")}>
      <span ref={pillRef} className="swd-pm-mode-indicator" aria-hidden="true" />
      {options.map(({ mode: key, label, Icon }) => (
        <button key={key} type="button" className="swd-pm-mode" aria-pressed={mode === key} onClick={() => onMode(key)}>
          <Icon />
          <span className="text-caption">{label}</span>
        </button>
      ))}
    </div>
  );
}
