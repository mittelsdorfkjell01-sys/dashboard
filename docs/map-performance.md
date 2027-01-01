# Leistung der Windstriche auf /map

Stand 2026-12-28. Entscheidung des Nutzers vom 2026-12-28.

## Anlass

Die Karte sollte „smoother wirken, als hätte man deutlich mehr FPS“. Gemessen
(`frontend/scripts/profile-map.mjs`, Windkarte bei A Coruña, Zoom 10, echtes Feld
aus Produktion, Chromium mit GPU):

- Der Hauptthread war schon auf einem schnellen Desktop zu 40–48 % belegt, davon
  das meiste in `ParticleLayer.render`. Pro Strich und Bild wurden 22 Spurpunkte
  projiziert und als Vierecke gebaut, ~1,4 Mio. Zahlen je Bild gingen an die GPU.
- Mit 4–6× gedrosseltem Prozessor (≈ Handy) sprang der Takt: Ein langsames Bild
  ließ das nächste doppelt so lange warten. 95. Perzentil 33–50 ms, Spitzen 50–67 ms.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Rust (WebAssembly) für die Partikel? | **Nein.** Was auf die GPU geht, läuft in Shadern (GLSL); Rust hilft nur bei CPU-Arbeit und brächte eine zweite Toolchain in den Vercel-Build. Die verbleibende CPU-Arbeit (Kopf je Strich bewegen) ist nach dem Umbau klein. |
| GPU | **Spuren auf der GPU:** Die CPU bewegt nur noch den Kopf jedes Strichs (Modellwind, Gelände, Lee, Wirbelstraße, Häuser – unverändert) und schreibt einen Punkt je Strich in einen Ring aus 22 Texturzeilen. Der Vertex-Shader liest den Ring, projiziert beide Enden jedes Segments und baut das geglättete Viereck. |
| 60 oder 30 fps | **60 fps als Ziel, fest 30 fps als Rückfall, nie springend** (`public-map/framePacer.ts`). 90/120-Hz-Bildschirme laufen mit ~60 (spart Akku, sieht kaum anders aus). Notstufe 15 fps. Herunter, wenn ein Viertel der Bilder einer Sekunde zu spät kam; hinauf nach ruhiger Phase, ein misslungener Versuch verdoppelt die Wartezeit (3 s … 60 s). |
| Spurlänge bei 30 fps | gleich lang wie bei 60: Ein langsames Bild bewegt den Kopf einmal und füllt die übersprungenen Spurpunkte gerade auf (kein zusätzlicher Strömungsschritt, sonst rechnet ein langsames Gerät mehr statt weniger). |
| Pixeldichte deckeln | **nicht gemacht.** Mit den Spuren auf der GPU kosten die 0,8-px-Striche kaum Füllrate; ein eigener Zwischenpuffer nur für sie kostete mehr, als er spart. Die Grundkarte bleibt scharf. |
| Wellenfarbe (Lee-Zellen) | Budget je Bild 10 → 4 ms. Bis alle Kacheln im Bild fertig sind, zeigt die Karte wie bisher das normale Feld. |
| Abtasten | `FieldSource.sample` und `TerrainFlowSource.wind` rechnen die Kachelposition einmal je Aufruf und legen keine Arrays/Text-Schlüssel mehr an (Ergebnisse unverändert, Tests). |

## Technik

- Ring: drei Texturen, `RGBA32F` (x, y als float32 hi + lo), `R32F` (Höhe), `RGBA32F` je
  Strich (Geburtsstempel, Farbe). Layout: Strich p in Slot s bei Texel
  (p mod 1024, s·3 + p div 1024), bis 3072 Striche. Je Bild ein `texSubImage2D` je Textur.
- Genauigkeit: Positionen relativ zur Bildmitte (hi/lo), die Kartenmatrix wird in float64
  auf die Mitte verschoben. Kein Zittern bis Zoom 18.
- Gültigkeit: Jeder Slot hat einen Stempel (Uniform-Array). Ein Segment zählt, wenn beide
  Enden nach der Geburt des Strichs geschrieben wurden. Ein sterbender Strich schreibt seinen
  stehenden Kopf erneut, so läuft die Spur aus wie vorher.
- Zeichnen: `drawArraysInstanced(TRIANGLE_STRIP, 4, Striche × 21)`, eigenes VAO und eigene
  Textureinheiten; MapLibre setzt seinen GL-Zustand nach jedem Custom Layer selbst zurück
  (`setDirty`).

## Ergebnis (gemessen 2026-12-28, gleiche Stelle, gleiche Daten)

| Prozessor | vorher: Bilder/6 s · p95 · max · Hauptthread | nachher |
|---|---|---|
| Desktop (1×) | 360 · 16,7 · 16,8 ms · 43 % | 360 · 16,7 · 16,8 ms · **5 %** |
| ≈ Handy (4×) | 300 · 33,4 · 49,9 ms · 42 % | **360 · 16,7 · 16,8 ms** · 28 % |
| schwaches Handy (6×) | 300 · 50,0 · 66,6 ms · 37 % | **358 · 16,7 · 33,4 ms** · 44 % |

Gezählt sind Animationsbilder des Browsers: Ruckeln bei Gesten und Scrollen. Das Bild der
Striche ist gleich (Vergleichsbilder bei Zoom 10 und 17).

## Grenzen

- Gemessen auf Chromium mit Desktop-GPU und gedrosseltem Prozessor, nicht auf echten Handys.
  Eine schwache Handy-GPU kann trotzdem auf 30 fps fallen; dann gleichmäßig.
- Die Strömung je Strich (Wind abtasten, Gelände, Häuser) bleibt auf der CPU. Sie ganz auf die
  GPU zu holen hieße Gelände-, Häuser- und Höhendaten als Texturen nachzubauen: großer Umbau,
  erst wenn Messungen auf echten Geräten es verlangen.
- Der Globus (Bildschirmspuren) nutzt denselben Ring mit Bildschirmkoordinaten.

## Startbudget

Option 12 (2026-12-29). Die Karte setzt drei Zeitmarken (`public-map/startMarks.ts`, User Timing und `window.__swdStart`):

| Marke | Bedeutung |
|---|---|
| `swd:map-ground` | Grundkarte vollständig (MapLibre `load`: Stil und alle ersten Kacheln) |
| `swd:map-spots` | Spots gezeichnet (erstes Bild nach dem Füllen der Spot-Quelle) |
| `swd:map-weather` | erstes Wetterbild (Striche oder Pfeile) |

**Ziele**, gemessen auf dem Live-Stand, `/map?mode=wind` über der Ostsee:

| | Desktop kalt | Desktop warm | Handy kalt (Slow 4G, 4× CPU) | Handy warm |
|---|---|---|---|---|
| Spots | ≤ 1,0 s | ≤ 0,6 s | **≤ 1,5 s auf 4G** (Vorschlag aus dem Reifeplan) | ≤ 1,0 s |
| Wetter | ≤ 1,5 s | ≤ 1,0 s | ≤ 2,5 s | ≤ 1,5 s |
| Grundkarte | ≤ 2,5 s | ≤ 1,5 s | ≤ 4,0 s | ≤ 2,5 s |

**Lokal gemessen** 2026-12-29 (`e2e/map-startup.spec.ts`, `vite preview`, Software-WebGL, aufgezeichnete Kacheln ungedrosselt):

| | Desktop kalt | Desktop warm | Handy kalt | Handy warm |
|---|---|---|---|---|
| Spots | 0,62 s | 0,57 s | 6,4 s | 6,2 s |
| Wetter | 1,41 s | 1,34 s | 8,5 s | 7,7 s |
| Grundkarte | 2,38 s | 2,47 s | 10,3 s | 9,9 s |

- Die Handy-Zahlen lokal sind kein Maß für live: `vite preview` liefert die Skripte unkomprimiert (2,8 MB statt ~0,8 MB gzip) und ohne Cache, daher auch kein Unterschied kalt/warm.
- Der e2e-Test hält großzügige Grenzen für CI (Software-WebGL) und fängt Sprünge, nicht die Ziele. Die Live-Messung folgt nach dem Deploy mit denselben Marken.
- CI (GitHub, Software-WebGL) maß am 2026-12-29 auf dem Desktop: Grundkarte 5,4–6,7 s, Spots ≤ 1,2 s, Wetter ≤ 4,2 s, Handy Grundkarte ≤ 14,3 s. Die Desktop-Grenze für die Grundkarte liegt deshalb bei 10 s.

**Live gemessen** 2026-12-31 auf surfwinddata.com (Stand mit #235, Headless-Chromium; Handy = 390×844, 4× CPU, ~1,6 Mbit/s, 150 ms Latenz):

| | Desktop kalt | Desktop warm | Handy kalt | Handy warm |
|---|---|---|---|---|
| Spots | 0,74 s ✓ | 0,65 s (Ziel 0,6) | 5,95 s ✗ (Ziel 1,5) | 1,31 s (Ziel 1,0) |
| Wetter | 1,63 s (Ziel 1,5) | 1,19 s (Ziel 1,0) | 8,55 s ✗ (Ziel 2,5) | 3,22 s ✗ (Ziel 1,5) |
| Grundkarte | 1,47 s ✓ | 1,33 s ✓ | 10,0 s ✗ (Ziel 4,0) | 2,19 s ✓ |

- Desktop liegt an oder knapp über den Zielen.
- Eine erste Messung zeigte Wetter kalt 6,7 s: Das war ein einmaliger Server-Kaltstart, weil das simulierte Windfeld eine neue Stunde auf Abruf rechnet (Kacheln 0,3 s Wartezeit, danach 25 ms).
- Handy kalt verfehlt die Ziele deutlich. Allein die Startskripte (~0,8 MB gzip) brauchen bei 1,6 Mbit/s rund 4 s. Die Ziele erreicht nur ein kleinerer Startteil (MapLibre und App getrennt, Karte vor dem Rest) – das ist ein eigener, größerer Umbau.

## Startbild (Handy kalt unter 1 s)

2026-12-31, Entscheidung „Startbild wie Startseite“. Anlass: Handy kalt (4× CPU, 150 ms Latenz) stand die Grundkarte erst nach 3,3 s, vorher war die Fläche leer; die Startseite löst dasselbe mit ihrem Foto.

- `frontend/index.html` malt im `<head>`, vor dem Stylesheet, die Esri-Luftbildkacheln der Startansicht als `#swd-map-poster`, mit exakt dem Rasterton der Karte (SVG-Filter = MapLibre-Shader für Sättigung, Kontrast, Helligkeit; Werte aus `SATELLITE_IMAGERY_PAINT`, Test prüft Gleichheit).
- Die Startkamera ist fest: ein Europa-Rahmen (`public-map/mapStart.ts`) statt des früheren Einpassens auf die Spots. Dieselbe Rechnung steht im Inline-Skript; `mapStart.test.ts` führt das Skript aus und vergleicht beide für 7 Fenstergrößen und geteilte Links. Damit springt die Karte nicht mehr, wenn die Spots kommen.
- `public-map/mapPoster.ts`: Die Karte startet mit durchsichtigem Boden unter dem Bild. Nach ihrem ersten vollständigen Bild (`load`) plus 400 ms Raster-Einblendung geht das Startbild weg; ebenso bei einer Geste, einem Kartenart-/Globus-Wechsel oder nach 20 s. Die 300-ms-Standardüberblendung von MapLibre ist für den Boden abgeschaltet, sonst blitzt es dunkel.
- Kein Startbild bei `ground=seafloor`, `globe=1`, Neigung/Drehung oder Kachelzoom außerhalb 1–12. Auch nicht beim Wechsel von der Startseite per Klick (kein neues Dokument), nur beim direkten Laden von /map.
- Marke `swd:map-poster` (Startbild gemalt), zusätzlich zu den drei Marken oben.
- CSP: das neue Inline-Skript steht mit seinem Hash in `vercel.json` und `Caddyfile`.

**Gemessen** lokal (`vite preview`, echte Esri-Kacheln, 4× CPU, 150 ms): Startbild 0,55–0,58 s, FCP ~0,53 s, Grundkarte ~3,6 s, danach gleichbleibende Helligkeit im Filmstreifen (kein Blitz). e2e (`e2e/map-boot.spec.ts`, aufgezeichnete Kacheln): Desktop 0,57 s, Handy 0,58 s.

- Vorbehalt: Die Latenz-Emulation verzögert jede Anfrage, aber nicht den TCP/TLS-Aufbau. Live kommen die Handshakes zu Vercel und Esri dazu.

**Live gemessen** 2027-01-01 auf surfwinddata.com (#240, 390×844, 4× CPU, 150 ms, je 3 Läufe kalt):

| Profil | Startbild | FCP | Spots | Grundkarte |
|---|---|---|---|---|
| wie Startseite (ohne Bandbreitengrenze) | **0,72–0,73 s ✓** | 0,51–0,63 s | 1,9–2,3 s | 3,4–3,7 s |
| zusätzlich 1,6 Mbit/s | 1,91–1,94 s ✗ | 1,83–1,85 s | 6,5 s | 9,5 s |

- Ziel < 1 s auf dem Startseiten-Profil erreicht; kein Sprung, Startbild nach der Übergabe weg, keine CSP- oder Skriptfehler.
- Mit 1,6 Mbit/s kommt schon der erste Pixel (FCP) erst nach 1,8 s: HTML (10 KB) und CSS (22 KB gzip) teilen sich die Leitung mit den ~33 Startskripten (~0,8 MB). Die DevTools-Drosselung kennt keine Prioritäten, ein echtes Netz bevorzugt CSS und Bilder; echte Geräte prüft die Abhakseite.

## Last und Ruhe

- **Lastregler** (Option 10, `LoadGovernor` in `framePacer.ts`): Muss der Taktgeber die Striche zwei Sekunden lang verlangsamen, sinkt zuerst die Strichdichte (75 %, 50 %), dann die Auflösung der geschützten Feldkacheln (128 → 64 px). Daten werden nie weggelassen: jede Stunde, Kachel und jeder Wert bleibt. Zehn ruhige Sekunden heben eine Stufe zurück. Stufe sichtbar als `data-load` an der Karte.
- **Ruhe** (Option 11, `useMapActivity.ts`): Nach 60 s ohne Eingabe laufen die Striche mit halber Rate (~30 fps), die nächste Eingabe stellt sofort zurück (`data-idle`). Außer Sicht (eingebettete Karte weggescrollt, IntersectionObserver) zeichnen sie gar nicht (`data-offscreen`).
- **Nachladen** (Option 13): Meeresboden-Code (`seafloorProtocol.ts` mit PMTiles, 33,8 KB) lädt erst mit der ersten Meeresboden-Kachel oder beim Öffnen des Ebenen-Felds; 3D-Häuser (`lazyHouses.ts`) ab Zoom 13, zwei Stufen vor der Schwelle 15. Die Geländekorrektur bleibt im Hauptteil: ihre Hilfsfunktionen rechnen in jedem Bild der Ebenen, der Datenteil (Kacheln) lädt ohnehin erst ab Zoom 8,5.
- **Worker** (Option 14, `fieldDecode.ts`): Feldkacheln werden im Web Worker entpackt und umgerechnet, Bytes und Float-Arrays übertragen statt kopiert. Ohne Worker wie vorher im Hauptthread. Gemessen beim Verschieben (e2e): kein langer Frame mit Skriptanteil über 50 ms.
- **Datensparen** (Option 15, `allowsPrefetch`): kein Vorladen bei Save-Data, 2G und seit 2026-12-29 auch 3G.
- **DPR-Deckel** (Option 9): bewusst nicht gebaut, s. „Entscheidungen“ oben (Striche auf der GPU kosten kaum Füllrate, ein Zwischenpuffer kostete mehr, die Grundkarte bleibt scharf).
