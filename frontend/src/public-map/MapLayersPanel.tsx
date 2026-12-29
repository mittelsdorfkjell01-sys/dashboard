import type { Dispatch, SetStateAction } from "react";
import { t } from "i18next";
import { IslandDivider, IslandGrounds, IslandSwitch } from "../components/map/MapIsland";
import Segmented from "../components/ui/Segmented";
import type { ExplorerMode } from "../weather-map/fieldUrlState";
import type { WaveComponent } from "./fieldSample";
import { reducedMotion, type Layers } from "./mapHelpers";
import type { GroundView } from "./mapStyle";

/** The Ebenen panel's content (option 43, split out of PublicMap.tsx on 2026-12-29). */
export default function MapLayersPanel({ mode, view, applyView, europe, placesOn, setPlacesOn, layers, setLayers, components, component, setComponent }: {
  mode: ExplorerMode;
  view: GroundView;
  applyView: (next: GroundView) => void;
  /** Meeresboden and the depths exist over Europe only. */
  europe: boolean;
  placesOn: boolean;
  setPlacesOn: (on: boolean) => void;
  layers: Layers;
  setLayers: Dispatch<SetStateAction<Layers>>;
  components: WaveComponent[];
  component: WaveComponent;
  setComponent: (next: WaveComponent) => void;
}) {
  const weather = mode !== "spots";
  const fieldOn = mode === "wind" ? layers.wind.field : mode === "waves" ? layers.waves.field : false;
  return (
    <>
      <IslandGrounds
        label={t("map.baseMap")}
        value={view.ground}
        onChange={(ground) => { if (view.ground !== ground) applyView({ ...view, ground }); }}
        options={[
          { id: "satellite", label: t("map.satellite") },
          { id: "seafloor", label: t("map.mapGround"), disabled: !europe, title: t("map.europeOnly") },
        ]}
      />
      <IslandDivider />
      <IslandSwitch id="swd-pm-layer-depths" label={t("map.depths")} checked={view.depths} disabled={!europe && !view.depths} title={t("map.europeOnly")} onChange={(on) => applyView({ ...view, depths: on })} />
      <IslandSwitch id="swd-pm-layer-globe" label={t("map.globe")} checked={view.globe} onChange={(on) => applyView({ ...view, globe: on })} />
      <IslandSwitch id="swd-pm-layer-places" label={t("map.places")} checked={placesOn} onChange={setPlacesOn} />
      {weather && <>
        {mode === "wind" ? (
          <>
            {/* The wind's colour (2026-12-28): over the map as a field, or on the streaks themselves. */}
            <Segmented<"field" | "streaks">
              className="swd-pm-segment w-full"
              label={t("map.windColour")}
              value={layers.wind.field ? "field" : "streaks"}
              onChange={(key) => setLayers((current) => ({ ...current, wind: key === "field" ? { ...current.wind, field: true } : { field: false, display: "particles" } }))}
              options={[
                { id: "field", label: t("map.colourField") },
                { id: "streaks", label: t("map.colouredParticles"), disabled: reducedMotion() },
              ]}
            />
            <Segmented<"particles" | "arrows">
              className="swd-pm-segment w-full"
              label={t("map.drawWindAs")}
              value={reducedMotion() ? "arrows" : layers.wind.display}
              // Arrows carry no colour: with them the field comes back, or the wind would have none.
              onChange={(key) => setLayers((current) => ({ ...current, wind: { field: key === "arrows" ? true : current.wind.field, display: key } }))}
              options={[
                { id: "particles", label: t("map.particles"), disabled: reducedMotion() },
                { id: "arrows", label: t("map.arrows") },
              ]}
            />
          </>
        ) : (
          <>
            <IslandSwitch id="swd-pm-layer-field" label={t("map.colourField")} checked={fieldOn} onChange={(on) => setLayers((current) => ({ ...current, waves: { ...current.waves, field: on } }))} />
            <IslandSwitch id="swd-pm-layer-arrows" label={t("map.arrowsDirection")} checked={layers.waves.arrows} onChange={(on) => setLayers((current) => ({ ...current, waves: { ...current.waves, arrows: on } }))} />
            {components.length > 1 && (
              <Segmented<WaveComponent>
                className="swd-pm-segment w-full"
                label={t("map.waveComponent")}
                value={component}
                onChange={setComponent}
                options={components.map((key) => ({ id: key, label: { total: t("map.total"), swell: t("map.swell"), sea: t("map.windSea") }[key] }))}
              />
            )}
          </>
        )}
        {mode === "wind" && reducedMotion() && <p className="text-caption text-muted">{t("map.reducedMotion")}</p>}
      </>}
    </>
  );
}
