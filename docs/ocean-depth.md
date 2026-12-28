# Meeresboden und Wassertiefen („Ocean X-Ray & Coastal Depth“)

Stand 2026-12-26. Entscheidungen des Nutzers vom selben Tag, nach zwei Runden
an einem Entwurf auf echten Daten.

## Anlass

Für Wassersport zählt, wie tief es vor dem Strand ist: Sandbänke, Rinnen, Riffe.
Die Karten zeigten bisher nur eine grobe Meerestönung (Mapzen, 1–2 km).

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Kartenarten | seit 2026-12-28 nur noch **Satellit** (Standard) und **Karte** (intern `seafloor`, bis 2026-12-28 „Meeresboden“ genannt: Meeresboden im Meer, Relief an Land); das alte Gelände, die alte Karte und die dunkle Karte sind entfernt. |
| Ebenen | **Wassertiefen** (Schalter, beide Kartenarten), schaltet sich mit Meeresboden NICHT mehr mit ein (2026-12-28). |
| Gebiet | nur Europa (EMODnet). Außerhalb normales Wasser, Einträge ausgegraut. |
| Wassertiefen | Linien mit Beschriftung + Stufen; keine weiße Wasserlinie an der Küste |
| Meeresboden | Wasser zu 14 % sichtbar, Farbwelt „Tiefsee“ (seit 2026-12-28 Nutzerfarben aus dem Artefakt „Meeresboden: Neigung, Windstriche, Farben“: Türkis #00D1D1 im Flachen bis #0A2B55 in der Tiefe, Reliefschatten voll), Stufen in den Farben des Meeresbodens; ohne Wassertiefen weicher Verlauf |
| Kippen | Rechtsklick + Ziehen oder gedrücktes Mausrad + Ziehen, Handy zwei Finger (/map); nie Drehen. Meeresboden 2× überhöht. Nur Meeresboden kippt; Satellit und Globus bleiben flach, die Neigung kommt beim Zurückwechseln wieder. Maus (2026-12-28, Nutzer-Einstellung aus dem Artefakt „Kamera-Gefühl“, `public-map/mouseCamera.ts`): Drehen 0,3°/px überall gleich, Kippen 0,4°/px, geglättet 120 ms, weicher Anlauf 6°, Abbremsen 20° vor oben (Stärke 0,5), Nachlauf 60 ms, Achsensperre 32°, bis 65° Neigung (Nutzerwahl 2026-12-28; MapLibre zeigt ab 68,75° Himmel; zwischendurch 80° und 66,5°); heller Himmel mit Dunst am Horizont |
| Wind | verhält sich, als wäre das Wasser da: Partikel, Farbfeld und Pfeile liegen über dem Meer auf 0 m, nicht auf dem Boden |
| Werte | küstennah interpoliert und geglättet; beim Antippen „x m tief · Modell, geglättet“ |
| Karten | /map und Spot-Info, beide mit Satellit \| Meeresboden in der Insel (Meeresboden außerhalb Europas ausgegraut) |
| Küste | jede Meeresboden-Kachel wird auf die OSM-Meeresfläche (`water`, class ocean) zugeschnitten: Land und Seen bekommen keine Tiefenfarben, Meer nahe echter Tiefen mind. −1,5 m (Laboe-Fix 2026-12-28, `seafloorProtocol.ts`) |

## Lösung

- **Daten:** `frontend/scripts/build_depth_tiles.py` baut aus EMODnet Bathymetry
  (WCS `emodnet__mean`, 1/16′ ≈ 115 m, CC BY 4.0) und Mapterhorn (Land) zwei
  PMTiles-Dateien:
  - `seafloor.pmtiles`: Terrarium-WebP, 512 px, Zoom 5–7 überall, 8–10 nur an
    Küsten und auf dem Schelf (flacher als 300 m).
  - `lines.pmtiles`: Tiefenlinien als Vektorkacheln bis Zoom 9.
  - Geglättet: Gauß über das EMODnet-Gitter, dann kubisch abgetastet; Linien
    mit Chaikin gerundet.
  - Nur innerhalb des Wassers der Karte selbst (OpenFreeMap). Sonst wurden
    Polder hinter Deichen blau (Zeeland, gemessen).
  - Wasser bis 400 m neben echtem Meer bekommt mindestens die flachste Stufe,
    sonst lief ein heller Saum an jeder Küste entlang.
- **Ablage:** `depth/<version>/` im R2-Bucket der Forecasts, über den Rewrite
  `/map-depth/:path*` auf der eigenen Domain (CSP bleibt `'self'`). Es entstehen
  keine laufenden Kosten (R2 frei bis 10 GB, kein Egress).
  - Gebaut und hochgeladen wird von Hand mit dem Workflow „Depth tiles“.
  - Eine Version wird nie überschrieben. Ein neuer Build kommt in eine neue
    Version, danach `SEAFLOOR_BASE_URL` in `frontend/src/lib/mapTileSources.ts`
    anpassen.
- **Browser:** `frontend/src/lib/seafloorProtocol.ts` (`seafloor://`, `depthlines://`).
  - Eine Kachel, die die Datei nicht hat, wird aus der nächstgröberen
    geschnitten und bilinear vergrößert, das Land kommt aus Mapterhorn.
  - Ist die Datei nicht lesbar, fragt die Karte nicht weiter an und zeigt normales
    Wasser.
- **Stil:** `frontend/src/lib/mapLook.ts` (`seafloorParts`, `depthParts`).
  - Tiefenebenen tragen `metadata["swd:depths"]`. `setDepths` und `setGround`
    schalten sie um, ohne den Stil neu zu laden.
- **3D:** in `frontend/src/public-map/mapStyle.ts`.
  - `keepWeatherOnSurface` hebt für `map.project` und `queryTerrainElevation`
    den Boden über dem Meer auf 0 m.
  - `reachDeepest` verhindert die schwarzen Löcher über tiefen Rinnen. Die ferne
    Schnittebene richtete sich sonst nach der Mittelkachel.

## Auswirkungen

- Größe für Europa geschätzt 2–4 GB, Build etwa 30–90 Minuten in GitHub Actions.
- Quellenangabe EMODnet in beiden Karten, Datenschutz um R2 und EMODnet ergänzt.
- Offen: Range-Abrufe durch den Vercel-Rewrite sind erst nach dem ersten Upload
  prüfbar (`curl -H "Range: bytes=0-126" https://surfwinddata.com/map-depth/v2/seafloor.pmtiles`
  muss 206 liefern).

## Nachträge 2026-12-27 (v2)

- **Übersicht:** Der Build leitet jetzt auch die Stufen 2–4 aus den feineren Kacheln ab
  (vorher erst ab 5). Grund: Die Startansicht von /map (Zoom ≈ 4,4) fordert bei
  512er-Kacheln Stufe 3 an, Meeresboden blieb dort unsichtbar. Tiefenlinien weiter erst ab 5.
  Ein Zusammensetzen im Browser aus Stufe-5-Kacheln wäre bis zu 17 MB gewesen.
- **Flache Buckel vor Sandküsten:** Mapterhorn hat vor manchen Küsten (Landes) breite
  Streifen mit +1–2 m, wo EMODnet −2 bis −10 m zeigt. Ab Zoom 11 (im Browser zusammengesetzt)
  standen sie als Plateaus. Regel jetzt: Tiefe < −2 m und Gelände < 3 m → Tiefe gewinnt;
  Klippen und Strände an der Wasserlinie bleiben Land.
- **Workflow:** Python 3.12 (contourpy 1.4), Pins ohne Kommentare, EMODnet-Antworten nur als
  TIFF gültig; EMODnet antwortet östlich von 43° O dauerhaft 404 → nach drei 404 ohne Tiefen.
- `v1` (ohne Stufen 2–4) bleibt in R2, bis `v2` live ist; danach löschbar.

## Nachtrag 2026-12-27: Gebietskante, alte Versionen

- **Kante überfadet (Nutzerwunsch):** Im Meeresboden legt `seafloorfade://` die normale
  Wasserfarbe über den Boden, in den letzten 2° vor dem Datenende weich auf 100 %, bis 0,25°
  darüber hinaus (dort zeichnet der Sprung auf 0 m sonst eine Klippe aus Schattierung und
  Linien). Nur über Wasser, Land bleibt; Tiefen beim Antippen unverändert. Datenende = ganze
  Zoom-7-Kacheln um `SEAFLOOR_BOUNDS`, im Osten 43° (EMODnet). Tiefenlinien liegen jetzt unter
  der Blende, Tiefen-Beschriftungen nur ≥ 1° innerhalb des Gebiets.
- **Alte Versionen löschen:** Workflow „Depth tiles delete“ (`scripts/depth_tiles_delete.py`)
  löscht `depth/<version>/`, verweigert die Version, die `mapTileSources.ts` liest.

## Flussmündungen weich (2026-12-28)

Anlass: Wo ein Fluss, eine Mündung oder eine Lagune ans Meer stößt, endete die Meeresboden-Farbe hart an der Grenze des OSM-Meerespolygons (Bild des Nutzers).
Lösung: `oceanOf` kennt jetzt Meer und anderes Wasser. Anderes Wasser bis 250 m vom Meer mit Boden bekommt einen Boden von −1,5 m (volle Farbe) bis −0,5 m (Trockenkante). Die Farbrampe zeichnet das als Übergang ins normale Wasser (`fadeIntoRivers`). Das Meer der Nachbarkacheln zählt mit, damit der Übergang an keiner Kachelkante endet.
Auswirkung: Gilt nur im Datengebiet; mit eingeschalteten Wassertiefen (Stufen) bleibt die Kante bewusst hart.

## 2026-12-28: Gelände der gekippten Karte geformt (G4 + K3)

- **Anlass:** Bei ×2 wirkte das Land zackig, und die Küste fiel als Wand ins Meer (Artefakt „Gelände runden und Küstenübergänge“).
- **Lösung:** Die neue Quelle `seafloorterrain://` dient nur als 3D-Gelände und formt die Höhen (`shapeTerrain`):
  - Land ×1,3 statt ×2 (Höhe × 0,65). Über die ersten 6 m Tiefe gleitet der Faktor auf ×2.
  - Das Gelände wird leicht gerundet (Gauß, σ ≈ 15 m).
  - Die Tiefe steigt auf den ersten 200 m vor dem Ufer weich an.
  - Das Land läuft auf den letzten 60 m rund ins Wasser. Steilküsten über 25 m behalten die halbe Kante.
  - Die Nachbarkacheln liefern einen Rand mit, deshalb gibt es keine Naht.
  - Der weiche Übergang in Flüsse kommt weiter von `fadeIntoRivers`.
- **Auswirkung:**
  - Farben, Schummerung und Tiefenanzeige bleiben bei `seafloor://` mit echten Höhen.
  - Häuser und Striche stehen über `queryTerrainElevation` automatisch auf dem geformten Gelände.
  - Spot-Info (Locator) nutzt dieselbe Gelände-Quelle.

