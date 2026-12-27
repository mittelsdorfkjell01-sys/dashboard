import { useId, useRef, useState } from "react";
import { InfoIcon } from "../lib/icons";
import { t } from "i18next";

type AttributionSource = "carto" | "esri" | "openfreemap";

/**
 * The map's sources, behind a small `i` (2026-10-11): the glyph alone, no
 * button surface, like every other mark on the map — and the panel unfolds to
 * the LEFT of it rather than over the map above, so the bottom edge stays one
 * line and nothing jumps upward when it opens.
 */
export default function LeafletAttributionDisclosure({
  source,
  tone = "light",
  className = "",
  heights = false,
  bathymetry = false,
}: {
  source: AttributionSource;
  /** The map shades terrain (Mapterhorn) and sea depth (Mapzen terrain tiles). */
  heights?: boolean;
  /** The map draws EMODnet's water depths (Meeresboden, Wassertiefen; 2026-12-26). */
  bathymetry?: boolean;
  tone?: "light" | "overlay";
  /** Extra class on the outer dock — lets a map move the glyph out of the way
   *  of its own bottom furniture (the wind map's forecast sheet). */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const overlay = tone === "overlay";

  return (
    <div
      className={`pointer-events-none absolute bottom-2 right-2 z-map-ui flex max-w-[calc(100%-1rem)] items-center gap-1.5 ${className}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        setOpen(false);
        buttonRef.current?.focus();
      }}
    >
      {open && (
        <aside
          id={panelId}
          aria-label={t("ui.mapSources")}
          className={`pointer-events-auto max-w-[280px] rounded-card border px-2.5 py-1.5 text-micro leading-relaxed shadow-card ${
            overlay
              ? "border-white/20 bg-black/85 text-white"
              : "border-line bg-surface/95 text-ink"
          }`}
        >
          {source === "carto" ? (
            <>
              ©{" "}
              <a className="underline underline-offset-2" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                {"OpenStreetMap"}
              </a>{" "}
              ©{" "}
              <a className="underline underline-offset-2" href="https://carto.com/attributions" target="_blank" rel="noreferrer">
                {"CARTO"}
              </a>
            </>
          ) : source === "openfreemap" ? (
            <>
              {t("ui.attrMap")}{" "}
              <a className="underline underline-offset-2" href="https://openfreemap.org" target="_blank" rel="noreferrer">
                {"OpenFreeMap"}
              </a>{" "}
              ©{" "}
              <a className="underline underline-offset-2" href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">
                {"OpenMapTiles"}
              </a>{" "}
              {t("ui.attrData")}{" "}
              <a className="underline underline-offset-2" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                {t("ui.osmContributors")}
              </a>
            </>
          ) : (
            <>
              {"Tiles ©"}{" "}
              <a className="underline underline-offset-2" href="https://www.esri.com/" target="_blank" rel="noreferrer">
                {"Esri"}
              </a>{" "}
              {t("ui.attrImagery")}{" "}
              {t("ui.attrReference")}{" "}
              <a className="underline underline-offset-2" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                {"OpenStreetMap"}
              </a>
            </>
          )}
          {heights && (
            <>
              {t("ui.heights")}
              <a className="underline underline-offset-2" href="https://mapterhorn.com/attribution" target="_blank" rel="noreferrer">
                {"Mapterhorn"}
              </a>
              {t("ui.depths")}
              <a className="underline underline-offset-2" href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">
                {"Mapzen Terrain Tiles"}
              </a>
            </>
          )}
          {bathymetry && (
            <>
              {t("ui.waterDepths")}
              <a className="underline underline-offset-2" href="https://emodnet.ec.europa.eu/en/bathymetry" target="_blank" rel="noreferrer">
                {"EMODnet Bathymetry Consortium"}
              </a>
              {" (CC BY 4.0)"}
            </>
          )}
        </aside>
      )}

      <button
        ref={buttonRef}
        type="button"
        aria-label={open ? t("ui.hideSources") : t("ui.showSources")}
        aria-expanded={open}
        aria-controls={panelId}
        title={open ? t("ui.hideSources") : t("ui.showSources")}
        onClick={() => setOpen((current) => !current)}
        className="swd-map-sources-glyph pointer-events-auto grid h-11 w-11 shrink-0 place-items-center rounded-full transition-transform duration-fast active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink motion-reduce:transform-none"
      >
        <InfoIcon width={14} height={14} />
      </button>
    </div>
  );
}
