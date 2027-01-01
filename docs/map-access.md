# /map: Bedienung und Zugang (Optionen 34–42)

Stand 2026-12-29, Reifeplan der Karte. Prüfungen: `frontend/e2e/map-ux.spec.ts`.

## Entscheidungen

| Option | Anlass | Lösung | Auswirkung |
|---|---|---|---|
| 34 Trefferfläche | Spots knapp danebengetippt wurden verfehlt | Tipp trifft im Umkreis von 3 mm (≈ 11 CSS-px), zwischen zwei Spots gewinnt der nähere | Test: 11/16 px → Spot A, 24 px → Spot C |
| 35 Ein Flug | Orte-Fokus und „beide zeigen“ flogen mit eigener Dauer und Kurve | `poiFocus` und `fitBounds` in der Spot-Karte nutzen `zoomStraight` / `straightZoomDuration` + `cameraEase` | Plus/Minus bleiben kurze Schritte (300/220 ms), keine Flüge |
| 36 Link merkt sich alles | Kartenart, Globus, Tiefen, Neigung, Drehung, Auswahl gingen beim Teilen/Neuladen verloren | `fieldUrlState` schreibt `ground`, `globe`, `depths`, `pitch`, `bearing`, `spot` bzw. `pt=lat,lon`; Standardwerte werden weggelassen | Alte Links bleiben gültig; `pt` nur außerhalb des Spot-Modus |
| 37 Antwort auf Eingaben | Tippen sollte sofort reagieren | Gemessen: Verarbeitung ≤ 25 ms je Eingabe | Darstellung auf SwiftShader ~130 ms (CI ohne GPU) |
| 39 Nur Tastatur | Ebenen-Feld steht im DOM vor der Leiste, Tab lief vom Feld weg; Escape ließ den Fokus auf `<body>` fallen | Öffnen per Tastatur setzt den Fokus auf die gewählte Kartenart; Escape gibt ihn an „Ebenen“ zurück (Listener im Capture, doppelter Escape-Handler in PublicMap entfernt) | Mausbedienung unverändert |
| 40 Bildschirmleser | Karte war stumm | Unsichtbare `aria-live="polite"`-Zeile (`MapStatus`, `useMapAnnouncement`, 600 ms entprellt): Karte, Stunde, Wert am Spot oder Punkt, Einheit ausgeschrieben | Keine sichtbare Änderung |
| 41 Bewegung stoppbar | Partikel ließen sich nicht anhalten | Umschalter heißt jetzt „Stehende Pfeile“; bei `prefers-reduced-motion` starten Pfeile statt Partikel | — |

## Kontrast auf Satellit (Option 42)

Gemessen live auf surfwinddata.com am 2026-12-29, 1280×800, Zoom 13 bzw. 12, 10 Küsten: Westerland, Tarifa, Fehmarn, Hvide Sande, Leucate, Garda Nord, Zandvoort, Brouwersdam, Prasonisi, Peniche.

| Element | Glyphe/Text gegen eigene Fläche | Fläche gegen Luftbild (schlechtester Punkt / Median, schlechtester Ort) |
|---|---|---|
| Zurück-Scheibe (weiß) | 16,8 : 1 | 1,5 : 1 (Leucate) / 8,1 : 1 |
| Lupe (weiß) | 16,8 : 1 | 1,3 : 1 (Zandvoort) / 4,0 : 1 |
| Quellen-Link (weiß) | 10,9 : 1 | 1,3 : 1 (Leucate) / 5,9 : 1 |
| Insel, Spots-Modus (dunkel) | 15,7 : 1, gewähltes Segment 16,8 : 1 | ~1,0 : 1 über dunklem Wasser |
| Insel, Wind/Wellen (hell) | 16,8 : 1, ungewählte Segmente 6,0 : 1 | — |

- WCAG 1.4.11 verlangt 3 : 1 für das, was ein Bedienelement erkennbar macht: Das ist hier die Glyphe auf ihrer eigenen, deckenden Scheibe. Diese Werte liegen überall bei mindestens 6,0 : 1, damit ist das Kriterium erfüllt.
- Der Scheibenrand selbst verschwindet stellenweise: weiß über hellem Sand, Brandung und Wolken, dunkel über tiefem Wasser.
- **Entscheidung 2026-12-31: Haarlinie in Gegenfarbe.** 1 px innen, 22 %: dunkel auf den weißen Scheiben und dem Quellen-Link, hell auf der dunklen Insel; kein Schatten (`public-map.css`, `map-island.css`).
- Nachgemessen (gleiche 10 Küsten, lokal, schlechtester Punkt von Linie oder Fläche gegen das Luftbild): Zurück 1,53 : 1, Lupe 1,27 : 1, Quellen-Link 1,31 : 1, Insel 1,0 → 1,44 : 1. Die 22-%-Linie hebt die Kante also kaum. 3 : 1 überall bräuchte etwa 80 % Deckkraft auf den weißen Scheiben und etwa 74 % Weiß auf der Insel (offene Entscheidung, gebaut ist 22 %).
- Messskript: einmalig, nicht im Repo (Bedienelemente ausblenden, Ring 3 px um jedes Element abtasten).
