# Geländekorrektur der Kartenanimation (terrain flow)

Stand 2026-12-27 (tf2). Entscheidungen des Nutzers vom 2026-12-26 und 2026-12-27.

## Anlass

Wind und Wellen auf `/map` kommen aus Modellen mit 2–25 km Gitter (ICON-D2, ICON-EU,
GFS; EWAM/GWAM). Eine Bucht, eine Landzunge oder ein Hügel hinter dem Strand ist
kleiner als eine Modellzelle. Bisher liefen die Partikel deshalb einfach über das
Gelände. Die Karte soll als Hilfswerkzeug zeigen, wie das Gelände den Wind
umlenkt, beschleunigt und abschattet und wie geschlossene Buchten Wellen dämpfen.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Abdeckung | ganz Europa (`EUROPE_BOUNDS`: 32° W – 45° O, 27° – 72° N), überall wo die Karte Wind/Wellen zeigt |
| Effekte | Umlenkung, Beschleunigung, Abschattung hinter Bergen (konservativ), Wellen in geschlossenen Buchten (konservativ) |
| Modell | eigenes schnelles Strömungsmodell (lineare Theorie per FFT, Prinzip WAsP), WindNinja nur als Gegenprobe |
| Ansicht | startet flach; Kippen und (seit 2026-12-27) Drehen nur in Gelände und Meeresboden: Handy zwei Finger, PC Rechtsklick + Ziehen. Karte, Satellit und Globus bleiben flach und genordet. Hebt „/map immer flach“ vom 2026-12-25 auf. |
| Forecast | **Testphase: keine Rückwirkung.** Spot-Forecast, Datenseite und angetippter Punkt zeigen nur rohe Werte. Nur die Animation (Partikel, Pfeile, Wellenfarbe) nutzt die Korrektur. |
| Backtest | später an einzelnen Orten |
| Darstellung je Verhalten (2026-12-27, Artefakt „Wind am Spot – Darstellungsvarianten“) | Lee **B Schlingern** (stärker gebremst, lange böige Erholung, keine Rückströmung), Kuppe **A Tempo**, Insel **C Wirbelstraße**, Düse **A Tempo**, Häuser **B Nachlauf, stärker** (docs/buildings-3d.md), Ablandig **A Tempo** |

## Lösung

### Modell (`app/terrain_flow/model.py`, reines numpy)

1. **Umlenkung und Beschleunigung:** neutrale lineare Potentialströmung über dem
   Gelände im Fourierraum: û' = k (k·U)/|k| · ĥ · F(k). Linear in der
   Windrichtung, also reichen drei inverse FFTs für alle 12 Sektoren.
   - **Kein Doppelzählen:** Hochpass bei 12 km Wellenlänge. Was das Wettermodell
     schon auflöst (große Gebirge), bleibt ihm überlassen.
2. **Abschattung (Lee-Regel, tf2 „Schlingern“):** Lineare Theorie kann hinter
   einem Rücken nicht ablösen. Deshalb entscheidet der steilste Horizont in
   Windrichtung aufwärts. Daraus folgt der Abstand hinter dem Hindernis in
   Hindernishöhen, n = 1 / tan.

   | n (Höhen hinter dem Kamm) | ≤ 3 | 10 | 20 | ≥ 30 |
   |---|---|---|---|---|
   | Tempo-Verlust | 45 % | 33 % | 20 % | 0 |
   | Turbulenz (Schwanken) | 1 | 0,5 | 0,15 | 0 |

   - Ablösen nur hinter einer steilen Leeseite (Gefälle ≥ 0,15 je Pixel, Kamm bis
     4 Pixel davor). Ein sanfter Anstieg zählt halb so hoch, eine lange, gleichmäßige
     Neigung macht also kein Lee.
   - Keine Rückströmung, keine Rotoren. Reichweite 20 km (30 Höhen eines 650-m-Rückens).
   - tf1 (2026-12-26) war: ab tan 0,08 bis tan 0,25, höchstens −35 %.
2a. **Ablandiger Uferstreifen (tf2, „Ablandig A Tempo“):** Über Wasser mit Land
   in Windrichtung aufwärts ist der Wind langsamer und böiger:
   Verlust 30 % × e^(−Fetch/400 m), Turbulenz 0,6 × e^(−Fetch/400 m).
3. **Wellen-Exposition:** 5 Strahlen (±20°) über die Wassermaske gegen die
   Dünungsrichtung, Reichweite 15 km. Daraus folgt der offene Anteil.
   - Faktor = 0,3 + 0,7 × offen.
   - Nur Dämpfung, nie Verstärkung.

**Konservative Grenzen:**
- Geschwindigkeitsfaktor 0,5 … 1,3
- Drehung ±40°
- Welle ≥ 0,3

### Kacheln (`app/terrain_flow/tiles.py`)

- Web-Mercator-Zoom 9, 256 px (~195 m bei 50° N), 12 „von“-Sektoren à 30°.
- Je Kachel und Sektor zwei PNGs unter `tf2/{wind|waves}/{sektor}/9/{x}/{y}.png`:
  - `wind` RGB:
    - R = Faktor `1 + (R-128)/254`
    - G = Drehung `(G-128)/127 × 45°` (im Uhrzeigersinn +)
    - B = Turbulenz `(B & 127)/127`, Bit 128 = Meer (nur wo Turbulenz > 0; für die
      Wirbelstraße). tf1 war `B/255`.
  - `waves` Grau: Exposition `L/255`
- Neutral (offenes Meer, flaches Land): 1×1-PNG, wird als „keine Korrektur“ gelesen.
- Höhen: AWS Terrain Tiles (Terrarium, mit Bathymetrie: Meer < 0), auf Platte
  zwischengespeichert. Fehlt eine Kachel, gilt Meereshöhe, es wird nichts erfunden.
- Rechenzeit: ~0,65 s pro Kachel in tf1, tf2 ~15 % mehr (dichtere Lee-Abtastung, Uferstreifen); 12 320 Kacheln für Europa.

### Ausliefern

- `GET /terrain-flow/tf2/…` (`app/api/terrain_flow.py`, Version aus `app/terrain_flow.VERSION`), aus `TERRAIN_FLOW_DIR`,
  `Cache-Control: immutable`.
- Aus, solange `TERRAIN_FLOW_ENABLED` nicht gesetzt ist.
- Lokal rechnet die Route eine fehlende Kachel beim ersten Abruf
  (`TERRAIN_FLOW_COMPUTE_ON_DEMAND`).
- Vorrechnen: `python scripts/build_terrain_flow.py --out data/terrain-flow --workers 8`
  (ganz Europa, fortsetzbar) oder `--bbox=w,s,o,n`.

### Karte

- `weather-map/terrainFlow.ts` lädt Kacheln bei Bedarf. Sie ist erst ab Kartenzoom
  8,5 aktiv, darunter ist der Effekt kleiner als ein Pixel. Sie mischt die beiden
  Sektoren um die Windrichtung und liest bilinear.
- `VITE_TERRAIN_FLOW_URL` leer = aus. Eine Version am Ende (`…/tf1`) ersetzt der Client durch
  die, die er liest (`TERRAIN_VERSION`): Ein neues Format braucht keine Vercel-Änderung.
- **Partikel** (`ParticleLayer`):
  - Die Spuren liegen in Weltkoordinaten (Mercator + Höhe) und werden je Frame
    mit der Kartenmatrix projiziert. Gekippt laufen sie deshalb über das Gelände;
    beim Verschieben bleiben sie am Ort.
  - Jeder Schritt dreht und skaliert den Modellwind.
  - Im Lee schwanken die Striche langsam (bis ±38°, ±35 % Tempo) und leben bis
    zu 45 % kürzer.
  - Über dem Meer wird daraus eine Wirbelstraße („Insel C“): ein wandernder,
    abwechselnder Schwung (±34°, 1,4 km Wellenlänge längs, 0,9 km quer, wandert mit
    0,6 × Wind), den benachbarte Striche teilen.
  - Ab Zoom 15 fließen sie um Häuser (docs/buildings-3d.md).
  - Der Globus behält die bisherigen Bildschirm-Spuren.
- **Pfeile** (`ArrowLayer`): Richtung und Länge mit derselben Korrektur.
- **Wellenfarbe** (`FieldLayer`): ab Zoom 8,5 je Geländekachel 128² Zellen aus
  Wellenhöhe × Exposition.
  - Die Zellen werden mit 10 ms Budget pro Frame gebaut.
  - Bis alle Kacheln im Bild fertig sind, zeigt die Karte das normale Feld:
    nie halb gemalt und nie doppelt.
- **Kippen** (`PublicMap`, `mapStyle.syncTerrain`):
  - `maxPitch` 60.
  - Gelände (Mapterhorn, Überhöhung 1,5) nur im gekippten Zustand.
  - Ohne GPU (SwiftShader) kippt die Ansicht, aber ohne Geländenetz (gemessen
    2026-12-23: 10× langsamer).
  - Die Wassermaske (seit 2026-12-28 ein Pass der Hauptkarte, `public-map/waterMask.ts`)
    liegt auf Meereshöhe; an der Küste (~0 m) trifft sie das gekippte Gelände.

## Auswirkungen und Grenzen

- **Ehrlich:** Thermik, Seewind, Föhn, nächtliche Kaltluft und Schichtung (Fr-Zahl)
  fehlen. Das Modell ist neutral und linear. Im Lee ist es eine Regel, keine
  Simulation.
- **Keine Forecast-Zahl ändert sich.** Wo Partikel in einer Bucht langsamer laufen,
  zeigt der angetippte Punkt weiterhin den rohen Wert (bewusst, Testphase).
- **Produktion seit 2026-12-28 (Option 16, Nutzerentscheidung „vorrechnen + hochladen“):**
  - Ganz Europa vorgerechnet (Workflow „Terrain flow tiles“, Lauf 52404678069, 8 Teile),
    nur Kacheln mit Korrektur auf R2 unter `terrain-flow/tf2/`: 105 164 Dateien, 3,26 GB.
    Neutrale Kacheln fehlen dort; die Karte liest 404 als neutral.
  - Die Karte liest sie über die Weiterleitung `/terrain-flow/…` (gleicher Ursprung, keine
    CSP-Änderung): `VITE_TERRAIN_FLOW_URL=/terrain-flow/tf2` im `buildCommand` von `vercel.json`.
    Stichprobe Kieler Bucht: R2-Kachel byte-gleich mit der bei Bedarf gerechneten.
  - `/api/terrain-flow` bleibt als Rückfall bestehen, wird von der Karte aber nicht mehr gefragt.
- **Vorher (Entscheidung 2026-12-26: „Vercel rechnet bei Bedarf“):**
  - Projekt surfwinddata: `TERRAIN_FLOW_ENABLED=true`,
    `TERRAIN_FLOW_DIR=/tmp/terrain-flow` (nur `/tmp` ist auf Vercel beschreibbar),
    `VITE_TERRAIN_FLOW_URL=/api/terrain-flow/tf1` (gleicher Ursprung, keine CSP-Änderung;
    der Client fragt trotzdem tf2 ab, siehe oben). Alte tf1-Dateien in `/tmp` verfallen mit der Instanz.
  - Eine Kachel kostet ca. 4 s CPU (DEM laden + rechnen) und wird nur ab Kartenzoom 8,5
    angefragt. `s-maxage` hält sie am Vercel-Edge, `/tmp` je Instanz.
  - Grenze: Bei echtem Verkehr frisst das das freie CPU-Kontingent. Dann vorrechnen
    (`scripts/build_terrain_flow.py`, ca. 3,5 h, wenige GB) und auf R2 legen
    (CSP `connect-src` erweitern).
- **Simulierter Wind (Entscheidung 2026-12-26):** Solange Neon aus ist, zeigt /map
  für alle Besucher ein simuliertes Windfeld (`app/spatial_fields/simulated.py`,
  `WEATHER_FIELD_SIMULATED=true`), ohne Hinweis auf der Seite. Es braucht weder
  Datenbank noch Speicher. Sobald `WEATHER_FIELD_PUBLIC_ENABLED` an ist, gilt wieder
  das echte Feld; dann `WEATHER_FIELD_SIMULATED` entfernen.
- **Backtest danach:** Korrekturfaktor am Spot × roher Forecast gegen Stationen
  (WP1-Harness, Spalte `variant` ist dafür reserviert). Erst wenn die Abweichung
  sinkt, ist eine Rückwirkung auf den Forecast eine neue Entscheidung des Nutzers.
- **Quellen/Lizenz:** AWS Terrain Tiles (Mapzen; SRTM, GMTED, ETOPO1 u. a.) für das
  Modell, Mapterhorn für das 3D-Gelände. Beide sind frei, Namensnennung ist nötig,
  sobald es öffentlich wird.

## Nachbesserung 2026-12-28

- **Keine Kanten:** Drehung und Bremsen aus den Geländekacheln erreichen einen Strich über 0,33 s statt sofort. Die Kacheln haben ~195-m-Zellen und werden bilinear gelesen, ihre Knicke zeigten sich als Ecken. Hinter einem Kamm sinkt ein Strich über 0,5 s ab und fällt nicht mit dem Boden. Steigen geht sofort.
- **Rauszoomen:** Striche, die näher dran gestartet sind, blenden beim Rauszoomen zufällig aus, und zwar so viele, wie die Ansicht größer geworden ist (4× je Zoomstufe). Vorher blieb ein dichter Knoten stehen, bis sie von selbst ausliefen.
- **Verdecken:** Gekippt verdecken Berge und Häuser die Striche dahinter.
- **Ebenen:** „Windfarbe: Farbfläche | Farbige Partikel“ statt des Schalters „Farbfläche“. Pfeile tragen keine Farbe, mit ihnen kommt die Fläche.
- **Küstenlinie:** Nur noch über einer Farbfläche. Über dem bloßen Meeresboden zog sie eine dunkle Naht, wo Meer und Fluss aneinanderstoßen.
- **Entschieden (Gelände):** „G4 Land flacher, Meer tief“ und „K3 K2 und weicher Fluss“ (Umsetzung in docs/ocean-depth.md, 2026-12-28).
- **Entschieden (Tempo, 2026-12-28):** Zeitraffer wie Windy und Windfinder. Das Tempo bleibt proportional zum Wind, die Strichlänge = Weg der letzten TRAIL_SECONDS. Nah am Spot läuft es höchstens 5× echt (Windy liegt auf höchstem Zoom bei etwa 5–6×). Die Bremse blendet zwischen 4 m/px (~z14) und 1 m/px (~z16) ein (`advectionPxPerSecond`). Bei 43° N gilt:
  - z16: 5× statt 8,8×
  - z15: 7,4× statt 15×
  - ab z13 unverändert (46× und mehr)
