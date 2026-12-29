# 3D-Häuser und Wind um Häuser

Stand 2026-12-27. Entscheidungen des Nutzers vom selben Tag.

## Anlass

Auf `/map` und der Spot-Karte waren Häuser flache Grundrisse. Gekippt soll man sehen,
wie ein Ort steht, und die Windpartikel sollen die Häuser umströmen. Genaue Werte sind
nicht das Ziel: Es ist eine Anschauung, kein Forecast.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Wo | `/map` und Spot-Karte, in Gelände und Meeresboden (den kippbaren Grundkarten), ab Zoom 15; nicht Karte, Satellit, Globus, nicht in eingebetteten Karten |
| Daten | Grundrisse und getaggte Höhen aus den OpenFreeMap-Kacheln (OpenStreetMap, ODbL), die die Karte schon lädt. Keine neue Quelle, kein Hosting (Recherche: `reports/Kostenlose 3D Gebäude für MapLibre.md`) |
| Dächer | erst flach, echte Dachformen später (MapLibre kann `fill-extrusion-roof-shape` noch nicht) |
| Höhe ohne Tag | Dichte-Regel (unten), nicht pauschal 2 Geschosse |
| Wind | Variante **Häuser B Nachlauf, stärker**: umströmen, dahinter auf ~10 % gebremst, Schatten 1,5× so lang, leichtes Schwanken |

## Höhenregel (`frontend/src/lib/buildings/heightRule.ts`)

- **Getaggt gewinnt:** `render_height`/`render_min_height` aus OpenFreeMap. 5 m ist dort
  der Ersatz für „nichts getaggt“ und gilt als unbekannt.
- **Sonst nach Dichte:**
  - D = bebauter Anteil im Umkreis von 100 m,
  - N = Zahl der Häuser im Umkreis von 500 m.

  | Ort | Bedingung | Geschosse |
  |---|---|---|
  | vereinzelt / kaum bebaut | N < 15 oder D < 4 % | 1 |
  | Dorf (15 ≤ N < 400) | D < 12 % | 1 |
  | | D ≥ 12 % | 2 |
  | Stadt (N ≥ 400) | D < 12 % (Stadtrand) | 1 |
  | | 12–25 % | 2 |
  | | ≥ 25 % (Zentrum) | 3 |

- Höhe = Geschosse × 3 m + 1 m (4 / 7 / 10 m).
- Schuppen unter 30 m²: 3 m. Halle über 1.500 m² außerhalb eines Stadtzentrums: 6 m.
- Umkreise als flächengleiche Quadrate über Summentabellen (25-m-Raster): Die Regel
  kostet für 100 wie für 100.000 Häuser gleich wenig.
- Gezählt wird über die gezeigten Kacheln plus einen Ring Nachbarkacheln. Am Rand der
  geladenen Fläche wird hochgerechnet, damit Häuser dort nicht schrumpfen.

## Umsetzung

- **Häuser zerlegen** (`buildingTiles.ts`): OpenFreeMap (planetiler) fasst je Kachel
  alle gleich hohen Häuser zu einem Multipolygon zusammen; gemessen bis zu 5.488 Häuser
  in einem Objekt (Biarritz). Feature-State je Haus geht deshalb nicht. Jeder äußere
  Ring samt Löchern wird wieder ein Haus, auf die Kachel zugeschnitten.
- **Worker** (`buildings.worker.ts`): lädt die z14-Kacheln (gleiche URLs wie die Karte,
  also aus dem Browser-Cache), rechnet die Regel und liefert GeoJSON für die
  `fill-extrusion`-Ebene und das Hindernisfeld für die Partikel. Gemessen: Regel
  10–30 ms für 3.500–27.000 Häuser.
- **Ebene** (`houses3d.ts`): Quelle und Ebene setzt der Controller selbst ein, nicht
  der Stil. Ein Stilwechsel (Thema, Grundkarte) nimmt sie mit; sie kommen mit den
  fertigen Häusern zurück. Farbe = die der flachen Grundrisse. Ein gekippter Blick
  lädt höchstens 3 km um die Mitte.
- **Wind um Häuser** (`buildingFlow.ts`, `ParticleLayer`):
  - Jedes Haus ist ein runder Körper mit r = √(Fläche/π).
  - Davor und daneben gilt Potentialströmung um einen Zylinder, bei 4 r ausgeblendet.
  - Dahinter liegt ein Nachlauf entlang des örtlichen Windes:
    - bis 1,5 × 1,45 H auf 10 % gebremst,
    - bis 4,5 × 1,45 H erholt,
    - nach hinten etwas breiter,
    - mit Schwanken.
  - Überlappende Nachläufe addieren sich nicht, der stärkste gilt.
  - Ein Partikel in einem Haus startet neu.
  - Reichweite höchstens 300 m je Haus.
  - Pfeile bleiben roh.

## Auswirkungen und Grenzen

- Keine Forecast-Zahl ändert sich.
- Die Häuser sind geschätzt, wo OSM keine Höhe hat (in Hamburg-Mitte ~60 % getaggt,
  in Biarritz ~9 %).
- Ein an der Kachelkante geschnittenes Haus besteht aus zwei Stücken. Für die Regel
  zählen sie als zwei, Schuppen- und Hallenregel gelten für sie nicht.
- Dachformen, Gebäudeteile mit eigener Form und echte Overture-Höhen kommen später
  (Overture-PMTiles: CORS offen, 181 GB, ODbL).

## Nachbesserung 2026-12-28 (Bilder des Nutzers vom gekippten Meeresboden)

| Anlass | Lösung | Auswirkung |
|---|---|---|
| Die Umströmung lag sichtbar *hinter* dem Haus | Die Striche schweben nah nur noch 3 m über dem Boden (12 m bis Zoom 13, dazwischen gleitend). Gekippt erschien ein Strich in 12 m Höhe ~25 m hinter dem Boden darunter. Häuser und Gelände verdecken die Striche dahinter (Tiefentest gegen MapLibres Tiefe, `renderingMode "3d"`). | Striche laufen sichtbar vor, neben und hinter dem Haus |
| Ein langes Haus quer zum Wind wurde kaum umströmt | Jedes Haus ist sein Rechteck (Richtung der langen Kanten, halbe Länge und Breite, `boxOf`), nicht mehr ein flächengleicher Kreis. Der Wind sieht die Breite quer zu ihm; der Abstand zählt ab der Hausfront. | Die Luft teilt sich schon vor dem Haus |
| Keine Verwirbelung im Nachlauf | Wirbelstraße: ein gemeinsamer Schwung (±42°), der sich alle 2,5 Hausbreiten umkehrt und mit den Strichen wandert. Die Natur hat 5 Breiten (St ≈ 0,2), halbiert, damit ein Wirbelpaar in den kurzen Nachlauf passt. Dazu ein wenig eigenes Schwanken. | Striche kräuseln sich hinter dem Haus gemeinsam |
| Am Hang steckte das Dach bergseitig im Boden (Keile) | MapLibre stellt jedes Haus auf die Geländehöhe seiner Mitte. Die Höhe wird gekippt so angehoben, dass das Dach mindestens 80 % der Haushöhe über dem höchsten Boden des Grundrisses steht (`roofOverSlope`). Abgefragt wird an bis zu 8 Ecken je Haus, neu gerechnet, sobald feineres Gelände da ist. | Talseitig wird die Wand höher (wie bei Häusern am Hang); Teile mit eigener Basis bleiben |

Kernbereich (10 %), Länge des Nachlaufs und Reichweite bleiben wie am 2026-12-27 gewählt.
