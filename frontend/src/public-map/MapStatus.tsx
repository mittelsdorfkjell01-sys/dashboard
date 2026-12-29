import { Link } from "react-router-dom";
import { t } from "i18next";
import { intlLocale } from "../lib/i18n/locale";
import { HELP_ANCHOR } from "../lib/infoSections";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import type { GroundView } from "./mapStyle";

/**
 * What the map says about itself (split out of PublicMap.tsx on 2026-12-29):
 * the error card, the short notice or offline line, the sources line, and
 * the screen reader's announcement of map, hour and value (option 40).
 */
export default function MapStatus({ mode, mapError, unavailable, spotsFailed, manifestState, onRetry, notice, online, loadedAt, view, showCredit, announcement }: {
  mode: ExplorerMode;
  mapError: string | null;
  unavailable: boolean;
  spotsFailed: boolean;
  manifestState: { status: string; message?: string };
  onRetry: () => void;
  notice: string | null;
  online: boolean;
  /** When the field last loaded (ms), 0 = never. */
  loadedAt: number;
  view: GroundView;
  showCredit: boolean;
  announcement: string;
}) {
  return (
    <>
      {(mapError || unavailable || spotsFailed) && (
        <div className="swd-pm-message" role="alert">
          <strong className="text-ui font-semibold text-ink">
            {spotsFailed ? t("map.spotsFailed") : mapError ? t("map.dataMissing") : manifestState.status === "offline" ? t("map.offline") : t("map.notYet", { map: mode === "waves" ? t("map.waveMap") : t("map.windMap") })}
          </strong>
          <p className="text-caption text-muted">{spotsFailed ? t("map.checkConnection") : mapError ?? manifestState.message ?? t("map.preparing")}</p>
          <button type="button" className="text-caption font-semibold text-accent" onClick={onRetry}>{t("map.retry")}</button>
        </div>
      )}
      {notice ? <p className="swd-pm-notice text-caption" role="status">{notice}</p>
        : !online && <p className="swd-pm-notice text-caption" role="status">{loadedAt ? t("map.offlineStamp", { at: new Intl.DateTimeFormat(intlLocale(), { hour: "2-digit", minute: "2-digit" }).format(loadedAt) }) : t("map.offline")}</p>}
      {/* The sources of what is shown, short, bottom left (2026-12-28; before behind a "!" in Ebenen); the full text is on Daten & Fragen. */}
      {showCredit && (
        <Link className="swd-pm-credit text-micro" to={`/fragen#${HELP_ANCHOR.mapSources}`} aria-label={t("map.creditLink")} title={t("map.creditLink")}>
          {view.ground === "satellite" ? t("map.creditSatellite") : ""}
          {view.depths || view.ground === "seafloor" ? t("map.creditHeights") + t("map.creditDepth") : ""}
          {t("map.creditMap")}
        </Link>
      )}
      {/* Map, hour and value for a screen reader (option 40), once the clock rests. */}
      <p className="sr-only" aria-live="polite" aria-atomic="true" data-testid="map-announcement">{announcement}</p>
    </>
  );
}
