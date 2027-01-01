# Gemeinsamer Kartenkern

Stand 2026-12-28. Optionen 2, 38 und 44 des Reifeplans, Entscheidung des Nutzers: „Gemeinsamer Kern“. Satellit sieht auf beiden Karten gleich aus, Spot-Info bleibt eine schlanke eigene Karte.

## Anlass

- /map und die Spot-Info-Karte beschrieben Kartenarten, Gelände und Himmel jeweils selbst (`public-map/mapStyle.ts`, `components/locator/standardStyle.ts`).
- /map wechselte die Kartenart mit `setStyle`:
  - Jedes Mal mussten Wetter- und Spot-Ebenen neu eingesetzt werden.
  - MapLibre 6.22 ließ dabei Texturen liegen (`docs/map-robustness.md`).
- Für die Wellenfarbe lief eine zweite, versteckte MapLibre-Karte mit:
  - zweiter WebGL-Kontext
  - doppelter Kachelabruf
  - `preserveDrawingBuffer`

## Lösung

- `lib/mapCore.ts` ist der einzige Ort für den Stil beider Kartenarten (`groundsStyle`), die Höhen beim Kippen (`terrain`, `terrain-sea`), den Himmel und den Wechsel (`setGround`).
  - Die Ebenen jeder Kartenart tragen ihr Präfix (`sat:`, `sea:`). Sichtbar ist nur die gewählte.
  - Die Teile und Farben bleiben in `lib/mapLook.ts`.
- Jede Karte legt ihren eigenen Inhalt darauf:
  - /map über `between`: Anker für die Wetterebenen, Küstenlinie, Wasserfläche der Maske.
  - Spot-Info: Pins und Route.
- /map wechselt die Kartenart in `showGround` (Sichtbarkeit, Küstenfarbe, Himmel) und den Globus mit `setProjection`. Es gibt kein `setStyle` mehr.
- Die Wassermaske ist ein Pass derselben Karte (`public-map/waterMask.ts`):
  - Eine durchsichtige Füllebene `swd-water-mask` lässt MapLibre die Wasserflächen in Dreiecke zerlegen.
  - `WaterMaskLayer.prerender` zeichnet diese Dreiecke je sichtbarer Kachel mit MapLibres `projectTile` in eine Textur. Das funktioniert flach und auf dem Globus.
  - Feld und Pfeile lesen die Textur wie vorher die Leinwand der Hilfskarte.

## Auswirkungen

- /map hat genau einen WebGL-Kontext. Der e2e-Test „the wave colour stops at the coast with one WebGL context only“ prüft das und schlägt ohne Maske fehl.
- Die Maske greift auf drei MapLibre-Interna zu: Tile-Manager, Bucket und GPU-Puffer. Nach einem MapLibre-Update prüfen. Fehlen sie, endet die Wellenfarbe an der groben Modellküste, und nichts bricht.
- Die Maske liegt gekippt auf Meereshöhe. An der Küste deckt sie sich mit dem Gelände, Bergseen würden gekippt leicht versetzt liegen. Die Wellenfarbe gibt es nur auf dem Meer.
- Die Maske hat kein Multisampling mehr. Die Kante wird linear gefiltert. Der Bildvergleich (Option 47) bleibt innerhalb von 4 %.
- Eine Änderung an einer Kartenart betrifft nur noch `mapLook.ts`/`mapCore.ts`.

## Kamera

Zoom-Grenzen, Neigung, Geländeüberhöhung und Namens-Überblendung stehen seit 2026-12-29 im Tuning-Register `frontend/src/public-map/mapTuning.ts` (Option 45), jeweils mit Wert, Entscheidungsdatum und Verweis auf die Begründung:

- Höchster Zoom 18 (2026-12-26, „sehr nah ranzoomen“), Spot-Zoom 12,5 (2026-12-22, N05), Übersicht höchstens 6 (2026-12-27).
- Neigung bis 65° (2026-12-28): Himmel erscheint ab 68,75°, gemessen über alle Zooms, Fenstergrößen und Tiefen.
- Geländeüberhöhung 1,5 (2026-12-23), Meeresboden 2 (2026-12-26, s. `docs/ocean-depth.md`).
- Namen blenden in 180 ms über (2026-12-02); vorher 0 ms, die Namen blinkten bei jedem Zoomschritt.

- Start ohne Kamera im Link: fester Europa-Rahmen (`public-map/mapStart.ts`, 2026-12-31) statt Einpassen auf die Spots; so kann das Startbild in `index.html` dieselbe Ansicht vorab malen (s. `docs/map-performance.md#startbild-handy-kalt-unter-1-s`). Eingebettete Karten ohne Mitte passen sich weiter auf ihre Spots ein.

## Aufteilung von PublicMap (Option 43)

`PublicMap.tsx` (vorher 1339 Zeilen) ist seit 2026-12-29 auf Hooks verteilt, ohne Verhaltensänderung:

| Datei | Aufgabe |
|---|---|
| `useMapInstance.ts` | die eine MapLibre-Karte: Erzeugen, Wetter-/Spot-Ebenen und Gelände bei jedem Style-Load, Kontextverlust, Abbau |
| `useFieldClock.ts` | Manifest, Uhr, Stunden der Zeitleiste |
| `useFieldTiles.ts` | Feldkacheln laden/vorladen, Ebenen füttern, Spotfarben |
| `useGround.ts` | Satellit/Karte, Globus, Tiefen, 3D-Häuser, Esri-Zoomgrenze, Küstenlinie |
| `useSpotSelection.ts` | Auswahl, Orte, Spot-Ebenen, Flug auf Spot/Gruppe (Bloom) |
| `useMapTap.ts` | Tipp auf Spot/Gruppe/Punkt, Tiefe an der Tippstelle |
| `useTileForecast.ts` | Vorhersage der Zeitleiste für Spot oder Punkt |
| `useDockMorph.ts`, `usePageFrame.ts` | Insel-Morph; Rad/Scrollleiste je nach Einbettung |
| `MapLayersPanel.tsx`, `mapHelpers.ts` | Inhalt des Ebenen-Felds; reine Hilfsfunktionen |

Geteilter Zustand läuft über Refs, die `PublicMap` besitzt und an die Hooks gibt; die Reihenfolge der Hooks entspricht der früheren Reihenfolge der Effekte.
