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
