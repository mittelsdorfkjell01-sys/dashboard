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
