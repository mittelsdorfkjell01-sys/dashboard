import { useEffect, useMemo, useRef, useState } from "react";
import "../lib/maplibreWorker";
import "../lib/imageryProtocol";
import "maplibre-gl/dist/maplibre-gl.css";
import { useRegions, useSpots } from "../lib/hooks";
import { useMapBack } from "../lib/mapBack";
import { spotPath } from "../lib/spotRoutes";
import { countryName } from "../lib/flags";
import { Link } from "react-router-dom";
import { ChevronLeftIcon } from "../lib/icons";
import type { Spot } from "../lib/types";
import type { WhereSelection } from "../lib/searchSubmit";
import { usePrefs } from "../context/PrefsContext";
import { useSpotOriginsMixed } from "../context/SpotOriginContext";
import type { FieldViewportBounds } from "../weather-map/contracts";
import { REGION_FOCUS_ZOOM } from "../weather-map/camera";
import { parseFieldUrlState, updateFieldUrl, type ExplorerMode } from "../weather-map/fieldUrlState";
import ForecastTile from "./ForecastTile";
import type { GroundView } from "./mapStyle";
import { useSiteTheme } from "../lib/theme";
import MapIsland, { IslandButton, LocateGlyph } from "../components/map/MapIsland";
import { MODES } from "./mapModes";
import SpotCallout from "./SpotCallout";
import SpotKeyList from "./SpotKeyList";
import type { SpotLayerState } from "./spotLayers";
import { zoomStraight } from "../lib/straightZoom";
import { overviewBounds } from "./overviewBounds";
import MapSearch from "./MapSearch";
import { PoiCarousel } from "../components/locator/LocatorSheets";
import { placeUrl } from "../lib/mapLinks";
import type { WaveComponent } from "./fieldSample";
import MapPins from "./MapPins";
import "./public-map.css";
import { t } from "i18next";
import { intlLocale } from "../lib/i18n/locale";
import { useOnline } from "../lib/useOnline";
import { HELP_ANCHOR } from "../lib/infoSections";
import { inkFor, OVERVIEW_MAX_ZOOM, overviewPadding, reducedMotion, toCanvasZoom, type Layers } from "./mapHelpers";
import { useMapInstance, type WeatherLayers } from "./useMapInstance";
import { useMapActivity } from "./useMapActivity";
import { useFieldClock } from "./useFieldClock";
import { useFieldTiles } from "./useFieldTiles";
import { useGround } from "./useGround";
import { useSpotSelection } from "./useSpotSelection";
import { useMapTap } from "./useMapTap";
import { useDockMorph } from "./useDockMorph";
import MapLayersPanel from "./MapLayersPanel";
import { preloadSeafloor } from "../lib/seafloorTiles";
import { useTileForecast } from "./useTileForecast";
import { usePageFrame } from "./usePageFrame";

/**
 * The public map (2026-11-19 redesign, reworked 2026-11-20): ONE MapLibre
 * surface for Spots, Wind and Wellen. The mode only changes what lies on the
 * ground — camera, spots and clock are shared.
 *
 * Stack, bottom to top: ground · colour field · particles · arrows · place
 * names · spot marks · chrome (back, mode switch, glyph stack, legend, the
 * slim spot bar and the forecast tile).
 *
 * Since stage 2 (2026-12-05) everything up to the spot marks is ONE MapLibre
 * map: field, particles and arrows are custom layers between the ground and
 * the names. Since 2026-12-28 there is no second map at all: the water
 * mask is a pass of this one (waterMask.ts), and both grounds live in its
 * style (lib/mapCore.ts, shared with the Spot-Info map).
 */
export default function PublicMap({ embedded, onSpotSelect }: {
  /** Docked inside a page (results, region, landing): Spots only, with no
   *  mode switch (2026-12-04, user decision; 2026-12-02 to 12-03 it offered
   *  all three), no back button or search, and it never writes the URL.
   *  Without a camera it frames the whole catalogue (the landing page).
   *  `spotsOnly` (the landing page, 2026-12-06) is accepted but implied by
   *  docking itself. `minimal` (results page, 2026-12-06) also drops the
   *  layer glyph and the spot bar: the page shows the chosen spot itself,
   *  through `onSpotSelect`. */
  embedded?: { center?: [number, number]; zoom?: number; spotsOnly?: boolean; minimal?: boolean };
  /** The spot chosen on the map (null once cleared), for a page that shows
   *  it in place of the spot bar. */
  onSpotSelect?: (spot: Spot | null) => void;
} = {}) {
  const goBack = useMapBack();
  const { units } = usePrefs();
  const originsMixed = useSpotOriginsMixed();
  // The page chrome follows the site theme; the map keeps its own look.
  const theme = useSiteTheme();
  const embeddedRef = useRef(Boolean(embedded));
  // The page the map was opened on. A last moveend can land after "Zurück"
  // has already routed away; written then, the map's lat/lon/z ended up on
  // the start page's address (/?mode=spots&…). Only write while still here.
  const mapPathRef = useRef(window.location.pathname);
  const writesUrl = () => !embeddedRef.current && window.location.pathname === mapPathRef.current;
  const rootRef = useRef<HTMLElement | null>(null);
  usePageFrame(rootRef, Boolean(embedded));
  const urlQuery = useRef(new URLSearchParams(embedded ? "" : window.location.search)).current;
  const initialUrl = useRef(embedded
    ? (() => {
      const base = parseFieldUrlState("");
      return { ...base, mode: "spots" as ExplorerMode, center: embedded.center ?? base.center, zoom: embedded.zoom ?? base.zoom };
    })()
    : parseFieldUrlState(window.location.search));
  // Which tabs the map offers: from a spot's Daten tab Wind and Wellen only
  // (`toggle=0`). A map docked in a page (landing, results, region) is a spot
  // overview with no tabs (2026-12-04, user decision; 2026-12-02 to 12-03 it
  // offered all three); the full-screen /map keeps Spots, Wind and Wellen.
  // `only=spots` (2026-11-28 to 2026-12-01) is still honoured for links
  // shared in that time.
  const weatherOnly = urlQuery.get("toggle") === "0";
  const minimal = Boolean(embedded?.minimal);
  const spotsOnly = Boolean(embedded) || urlQuery.get("only") === "spots";
  if (spotsOnly) initialUrl.current.mode = "spots";
  const hasUrlCamera = useRef(embedded ? Boolean(embedded.center) : urlQuery.has("lat"));
  const initialSpot = useRef(urlQuery.get("spot") ?? undefined);

  const [mode, setModeState] = useState<ExplorerMode>(initialUrl.current.mode);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const product: "wind" | "waves" = mode === "waves" ? "waves" : "wind";
  const [component, setComponent] = useState<WaveComponent>("total");
  const [layers, setLayers] = useState<Layers>(() => ({
    // The wind's colour field starts off (2026-12-28): the map stays as it is
    // and the streaks carry the colour; the Ebenen switch brings the field back.
    wind: { field: false, display: reducedMotion() ? "arrows" : "particles" },
    waves: { field: true, arrows: true },
  }));

  // --- ground: Satellit (default since 2026-12-28) or Meeresboden, flat or as a globe
  const [view, setView] = useState<GroundView>({ ground: "satellite", globe: false, depths: false });
  const viewRef = useRef(view);
  viewRef.current = view;

  // --- map (useMapInstance) -----------------------------------------------------
  const groundRef = useRef<HTMLDivElement>(null);
  const bloomRef = useRef<HTMLDivElement>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<{ center: [number, number]; bounds: FieldViewportBounds }>();
  /** The coastline over a colour field: only while one is drawn (2026-12-28: over the bare Meeresboden it drew a dark seam where sea and river meet). */
  const coastRef = useRef(false);
  const layersRef = useRef<WeatherLayers>({});
  const spotNamesRef = useRef(new Map<string, string>());
  const spotStateRef = useRef<SpotLayerState>({ spots: [], originsMixed: false, selected: null, spotsMode: initialUrl.current.mode === "spots", callout: initialUrl.current.mode === "spots" && !embedded?.minimal, ink: inkFor("satellite") });
  const { map, camera } = useMapInstance({
    groundRef, start: initialUrl.current, viewRef, modeRef, embeddedRef, coastRef, layersRef, spotNamesRef, spotStateRef, setMapError, setLayers, setViewport,
  });
  useMapActivity(map, rootRef, groundRef, layersRef);

  // --- data, clock and field tiles ---------------------------------------------------
  const { data: spotsData, error: spotsError, reload: reloadSpots } = useSpots({ limit: 500 });
  const spots = useMemo(() => (spotsData ?? []).filter((spot) => spot.coords), [spotsData]);
  const { data: regions } = useRegions();
  const { manifest, manifestState, reloadManifest, source, components, horizon, hours, fieldAt, changeTime, transitionRef } = useFieldClock({ viewport, product, component, setComponent });
  const { tilesRef, updateTonesRef, fieldLoadedAt } = useFieldTiles({
    map, mode, product, layers, component, source, fieldAt, hours, spots,
    liveTonesWanted: !minimal && manifestState.status !== "loading" && !source,
    layersRef, spotStateRef, transitionRef, setMapError, setViewport, writesUrl,
  });

  // The overview without a shared camera (the landing's map pill) opens over
  // Europe with all its spots in view (2026-12-27; 2026-12-26 it opened close
  // in on the densest coast — the Canaries).
  const framed = useRef(false);
  useEffect(() => {
    if (!map || framed.current || hasUrlCamera.current || !spots.length) return;
    framed.current = true;
    const bounds = overviewBounds(spots);
    if (bounds) map.fitBounds(bounds, { padding: overviewPadding(map), maxZoom: toCanvasZoom(OVERVIEW_MAX_ZOOM), duration: 0 });
  }, [map, spots]);

  // --- selection --------------------------------------------------------------
  const [layersOpen, setLayersOpen] = useState(false);
  const { selection, setSelection, selectedSpot, places, placeOpen, placesOn, setPlacesOn, selectSpot, zoomToCluster } = useSpotSelection({
    map, spots, mode, minimal, originsMixed, initialSpotId: initialSpot.current, bloomRef, spotStateRef, spotNamesRef, tilesRef, updateTonesRef, onSpotSelect,
  });

  // --- mode -------------------------------------------------------------------
  const setMode = (next: ExplorerMode) => {
    if (next === mode) return;
    setModeState(next);
    // Replace, not push (2026-11-21): a mode is a view of the same page, so
    // "Zurück" leaves the map instead of stepping through Wellen → Wind → Spots.
    if (writesUrl()) updateFieldUrl({ mode: next });
    // A tapped point only exists on the weather maps.
    if (next === "spots" && selection?.kind === "point") setSelection(null);
    setLayersOpen(false);
  };
  useEffect(() => {
    const onPop = () => {
      const next = parseFieldUrlState(window.location.search).mode;
      setModeState(next);
    };
    if (embeddedRef.current) return;
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [map]);

  // --- ground switching, houses, imagery zoom, coastline ----------------------------------
  const coastWanted = mode === "wind" ? layers.wind.field : mode === "waves" ? layers.waves.field : false;
  const applyView = useGround({ map, viewRef, setView, embeddedRef, rootRef, groundRef, layersRef, spotStateRef, coastRef, coastWanted });

  const { depthTap, depthPillRef } = useMapTap({
    map, mode, spots, viewRef, depthsOn: view.depths, selection, setSelection, selectSpot, zoomToCluster,
    placeOpen, dismissPlace: places.dismiss, closeLayers: () => setLayersOpen(false),
  });

  // --- the selected place's forecast (wind/waves) ----------------------------------
  const { selectedPoint, tileHours, tileLoading, tileSource } = useTileForecast(mode, selection, selectedSpot);

  // --- search, locate, list ----------------------------------------------------
  const resolvePlace = (picked: WhereSelection | null, text: string) => {
    if (!map) return;
    const needle = text.trim().toLowerCase();
    const spot = picked?.kind === "spot" && picked.id
      ? spots.find((candidate) => candidate.id === picked.id)
      : !picked && needle ? spots.find((candidate) => candidate.name.toLowerCase() === needle) : undefined;
    if (spot?.coords) { selectSpot(spot); return; }
    const region = picked?.kind === "region" && picked.id
      ? regions?.find((candidate) => candidate.id === picked.id)
      : !picked && needle ? regions?.find((candidate) => candidate.name.toLowerCase() === needle) : undefined;
    if (region?.center) zoomStraight(map, [region.center.lon, region.center.lat], toCanvasZoom(REGION_FOCUS_ZOOM));
  };

  const [user, setUser] = useState<[number, number] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const online = useOnline();
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(null), 3200); return () => window.clearTimeout(timer); }, [notice]);
  const zoomBy = (delta: number) => {
    if (!map) return;
    const duration = reducedMotion() ? 0 : 300;
    if (delta > 0) map.zoomIn({ duration }); else map.zoomOut({ duration });
  };
  const locate = () => {
    if (!navigator.geolocation) { setNotice(t("map.noGeolocation")); return; }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const at: [number, number] = [position.coords.longitude, position.coords.latitude];
        setUser(at);
        if (map) zoomStraight(map, at, Math.max(map.getZoom(), toCanvasZoom(9)));
      },
      () => setNotice(t("map.locationUnavailable")),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300_000 },
    );
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setLayersOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hasForecast = Boolean(tileHours);
  const docked = mode !== "spots";
  const dockRef = useDockMorph(rootRef, docked, [mode, hasForecast, Boolean(selection)]);

  // --- render ---------------------------------------------------------------------------
  const unavailable = mode !== "spots" && !manifest && manifestState.status !== "loading";
  const weather = mode !== "spots";
  const calloutOpen = !minimal && mode === "spots" && Boolean(selectedSpot);
  // Which weather layers are switched on, for tests and debugging: since
  // stage 2 they are layers inside the map, not elements on the page.
  const drawnLayers = (mode === "wind"
    ? [layers.wind.field && "field", reducedMotion() ? "arrows" : layers.wind.display]
    : mode === "waves" ? [layers.waves.field && "field", layers.waves.arrows && "arrows"] : []).filter(Boolean).join(" ");

  // Embedded in a page (landing, results, region) the map is a section of
  // that page with its own sub-heading; only the full-screen /map is the
  // page's main landmark with its h1 (2026-12-02: before, an embedded map
  // added a second <main> and <h1>).
  const Root = embedded ? "section" : "main";
  const Title = embedded ? "h2" : "h1";

  return (
    <Root ref={rootRef} data-island-frame data-lenis-prevent={embedded ? undefined : ""} className={`swd-pm${embedded ? " is-embedded" : ""} ${theme === "dark" ? "is-dark" : "sw-theme-light"} is-${mode} is-ground-${view.ground}${view.globe ? " is-globe" : ""}${weather ? " has-tile" : ""}${placeOpen ? " has-place" : ""}`} aria-labelledby="swd-pm-title">
      <Title id="swd-pm-title" className="sr-only">{t("map.title")}</Title>
      {/* The map surface is named per mode and says how to use it without a
          pointer (carried over from the retired MapView, main 2d9d172f). */}
      <p id="public-map-help" className="sr-only">
        {t("map.help")}
      </p>
      <div
        ref={groundRef}
        className="swd-pm-ground"
        // A named surface needs a role, also before (or without) WebGL —
        // axe flagged the bare labelled div in Firefox (2026-11-28).
        role="region"
        aria-label={mode === "spots" ? t("map.spotMap") : mode === "waves" ? t("map.waveMap") : t("map.windMap")}
        aria-describedby="public-map-help"
        data-map-ready={map ? "true" : undefined}
        data-layers={drawnLayers}
        data-tilted={camera.tilted ? "true" : undefined}
        data-bearing={camera.bearing}
      />
      {depthTap && (
        <div ref={depthPillRef} className="swd-pm-depth" role="status">
          <span className="swd-pm-depth-pill">
            <strong>{t("map.depthAt", { depth: depthTap.depth >= 100 ? Math.round(depthTap.depth / 10) * 10 : Math.round(depthTap.depth) })}</strong>
            <span>{t("map.depthModel")}</span>
          </span>
        </div>
      )}
      <div ref={bloomRef} className="swd-pm-bloom" aria-hidden="true" />

      {map && (
        <SpotKeyList map={map} spots={spots} selectedId={selectedSpot?.id} originsMixed={originsMixed} onSpot={selectSpot} onCluster={(mark) => void zoomToCluster(mark)} />
      )}
      {map && <MapPins map={map} user={user} tapped={selectedPoint} />}
      {/* The tapped spot's card sits on the spot (2026-12-25, variant 1); on
          Wind/Wellen the forecast strip carries the way to the spot. */}
      {map && calloutOpen && selectedSpot && (
        <SpotCallout
          map={map}
          spot={selectedSpot}
          editorial={originsMixed && selectedSpot.origin !== "community"}
          meta={[selectedSpot.regionName ?? selectedSpot.region, countryName(selectedSpot.regionCountry ?? undefined)].filter(Boolean).join(" · ")}
          href={spotPath(selectedSpot)}
        />
      )}

      {!embedded && <button type="button" className="back-glyph swd-pm-back" aria-label={t("map.back")} onClick={goBack}><ChevronLeftIcon className="text-title" /></button>}
      {!embedded && <MapSearch onResolve={resolvePlace} />}

      {(mapError || unavailable || (spotsError && !spots.length)) && (
        <div className="swd-pm-message" role="alert">
          <strong className="text-ui font-semibold text-ink">
            {spotsError && !spots.length ? t("map.spotsFailed") : mapError ? t("map.dataMissing") : manifestState.status === "offline" ? t("map.offline") : t("map.notYet", { map: mode === "waves" ? t("map.waveMap") : t("map.windMap") })}
          </strong>
          <p className="text-caption text-muted">{spotsError && !spots.length ? t("map.checkConnection") : mapError ?? ("message" in manifestState ? manifestState.message : t("map.preparing"))}</p>
          <button type="button" className="text-caption font-semibold text-accent" onClick={() => { setMapError(null); if (spotsError) reloadSpots(); reloadManifest(); }}>{t("map.retry")}</button>
        </div>
      )}
      {notice ? <p className="swd-pm-notice text-caption" role="status">{notice}</p>
        : !online && <p className="swd-pm-notice text-caption" role="status">{fieldLoadedAt.current ? t("map.offlineStamp", { at: new Intl.DateTimeFormat(intlLocale(), { hour: "2-digit", minute: "2-digit" }).format(fieldLoadedAt.current) }) : t("map.offline")}</p>}
      {/* The sources of what is shown, short, bottom left (2026-12-28; before behind a "!" in Ebenen); the full text is on Daten & Fragen. */}
      {!minimal && (
        <Link className="swd-pm-credit text-micro" to={`/fragen#${HELP_ANCHOR.mapSources}`} aria-label={t("map.creditLink")} title={t("map.creditLink")}>
          {view.ground === "satellite" ? t("map.creditSatellite") : ""}
          {view.depths || view.ground === "seafloor" ? t("map.creditHeights") + t("map.creditDepth") : ""}
          {t("map.creditMap")}
        </Link>
      )}

      <div ref={dockRef} className="swd-pm-dock">
        <MapIsland<ExplorerMode>
          className={weather ? "is-docked" : ""}
          label={t("map.controls")}
          touchZoom={Boolean(embedded)}
          // A map opened from a spot (`toggle=0`) offers the weather only;
          // one tab is no choice, so the Spots-only map shows no toggle.
          toggle={spotsOnly ? undefined : {
            label: t("map.mode"),
            value: mode,
            onChange: setMode,
            options: MODES.filter((option) => !weatherOnly || option.id !== "spots").map((option) => ({ id: option.id, label: option.label(), icon: <option.Icon /> })),
          }}
          // Plus/minus (2026-12-02): without them a page-embedded map only
          // zoomed with Ctrl/⌘ + wheel. Touch-only full-screen maps pinch.
          zoom={{ onIn: () => zoomBy(1), onOut: () => zoomBy(-1), inLabel: t("locator.zoomIn"), outLabel: t("locator.zoomOut"), disabled: !map }}
          actions={<IslandButton label={t("map.myLocation")} pressed={Boolean(user)} onClick={locate}><LocateGlyph filled={Boolean(user)} /></IslandButton>}
          layers={minimal ? undefined : {
            label: t("map.layers"),
            groupLabel: t("map.layers"),
            open: layersOpen,
            onOpenChange: (open) => { if (open) preloadSeafloor(); setLayersOpen(open); },
            content: (
              <MapLayersPanel
                mode={mode} view={view} applyView={applyView} europe={camera.europe}
                placesOn={placesOn} setPlacesOn={setPlacesOn} layers={layers} setLayers={setLayers}
                components={components} component={component} setComponent={setComponent}
              />
            ),
          }}
        />
        {weather && (
          <ForecastTile
            hours={hours}
            value={fieldAt}
            nowAt={horizon?.nowAt}
            onChange={changeTime}
            spotHref={selectedSpot ? spotPath(selectedSpot, "daten") : undefined}
            spotName={selectedSpot?.name}
            loading={tileLoading && !tileHours}
            forecast={tileHours}
            source={tileSource}
            onClose={selection ? () => setSelection(null) : undefined}
            windUnit={units.wind}
            waveUnit={units.wave}
            focus={mode === "waves" ? "wave" : "wind"}
          />
        )}
      </div>
      {placeOpen && places.selected && (
        <PoiCarousel
          pois={places.row}
          selectedId={places.selected.id}
          onSelect={places.select}
          hrefFor={(poi) => placeUrl([poi.lat, poi.lon], { label: poi.name, address: poi.address })}
          unit={units.distance}
        />
      )}
    </Root>
  );
}
