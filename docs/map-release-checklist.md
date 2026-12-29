# Karte: Release-Checkliste, Geräte und Gesten

Stand 2026-12-28 (Optionen 33 und 48 des Reifeplans). Gilt für jeden PR, der /map oder die Spot-Info-Karte ändert. Automatische Prüfungen laufen in CI. Was nur auf echter Hardware geht, steht hier als Prüfblatt. Pro Gerät dauert es etwa 15 Minuten.

## 1. Automatisch (CI muss grün sein)

- `npm run lint`, `tsc`, vitest
- e2e `public-map.spec.ts`, `map.spec.ts`
- Bildvergleich `map-visual.spec.ts` (Option 47): Satellit/Karte × Hell/Dunkel × Spots/Wind/Wellen, dazu Zoom 5 und 13. Kacheln kommen aus `e2e/fixtures/tiles` (aufgezeichnet, gezippt), Zufall und Uhr sind fest. Toleranz 4 % der Pixel.
  - Neue Vergleichsbilder nach einer gewollten Änderung: Workflow „Map visual baselines“ starten, Artefakt nach `frontend/e2e/map-visual.spec.ts-snapshots/` entpacken, committen. Lokale Windows-Bilder bleiben ungetrackt.
  - Neue Kacheln aufnehmen: `E2E_RECORD_TILES=1 npx playwright test e2e/map-visual.spec.ts`.
- Leistungsgrenzen `map-perf.spec.ts` (Option 50): Start-Skripte < 3300 KB (gemessen 2869), Karte bereit < 8 s, Bildabstand Wind < 120 ms, Blockierzeit in Ruhe < 300 ms je 5 s. Messwerte stehen als `perf`-Zeilen im CI-Log.
- Bundle-Check

## 2. Geräteliste

| Gerät | Warum | Wer |
|---|---|---|
| iPhone (Safari), einmal mit Stromsparmodus | iOS drosselt auf 30 fps, wirft bei Speicherdruck den WebGL-Kontext weg | Nutzer |
| Mittelklasse-Android (Chrome), z. B. Pixel 6a / Galaxy A5x | typische schwächere GPU | Nutzer |
| Desktop mit Maus | Maussteuerung, Rechtsklick-Drehen | Agent/Nutzer |
| Laptop mit Trackpad (Safari oder Chrome) | Pinch- und Scroll-Gesten | Nutzer |
| Desktop ohne GPU (Chromium `--disable-gpu`) | leichte Stufe ohne Gelände und Häuser | Agent (lokal) |

## 3. Prüfblatt je Gerät

Ankreuzen. Ein „nein“ blockiert den Release oder kommt als bekannte Einschränkung in den PR.

**Start und Fehler**
- [ ] /map kalt öffnen: Spots in ≤ 1,5 s (4G), Wind kurz danach
- [ ] App wechseln (Kamera), 30 s warten, zurück: Karte zeichnet wieder, nicht schwarz
- [ ] Flugmodus nach dem Laden: Spots und Feld bleiben stehen, mit „Stand hh:mm“
- [ ] Fehlertexte sind deutsche/englische Sätze, keine Systemmeldungen

**Bewegung und Akku**
- [ ] Partikel laufen flüssig, kein Ruckeln beim Schwenken
- [ ] 60 s nichts tun: Animation wird ruhiger (halbe Rate), bei Berührung sofort wieder voll
- [ ] Kartenart 10× wechseln: kein Hänger, kein Speicherabsturz

## 4. Gesten-Matrix (25 Fälle)

Erwartung je Fall: Die Karte bewegt sich so wie beschrieben, und die Seite scrollt nie, solange die Karte die Geste bekommt (und umgekehrt).

| # | Ort | Eingabe | Erwartung | iOS | Android | Trackpad | Maus |
|---|---|---|---|---|---|---|---|
| 1 | /map | ein Finger / Ziehen | verschieben | | | | |
| 2 | /map | zwei Finger auseinander / Pinch / Rad | zoomen um den Fingerpunkt | | | | |
| 3 | /map Karte | zwei Finger hoch/runter | kippen (bis 66,5°) | | | – | – |
| 4 | /map Karte | zwei Finger drehen | drehen | | | – | – |
| 5 | /map Karte | Rechtsklick + Ziehen | kippen und drehen | – | – | | |
| 6 | /map Satellit | Kippen versuchen | bleibt flach und genordet | | | | |
| 7 | /map | Doppeltipp / Doppelklick | eine Stufe hinein | | | | |
| 8 | /map | Tipp auf Spot | Spot-Kachel, Kamera fliegt hin | | | | |
| 9 | /map | Tipp 3 mm neben Spot | trifft den Spot (44-px-Fläche) | | | | |
| 10 | /map | Tipp zwischen zwei Spots | wählt den näheren | | | | |
| 11 | /map | Tipp auf freie Fläche (Wind) | Punkt-Forecast | | | | |
| 12 | /map | Geste während Kameraflug | Flug bricht sofort ab, Geste übernimmt | | | | |
| 13 | /map | Wisch von unten | Ebenen-Panel | | | – | – |
| 14 | /map | Zeitleiste ziehen | Stunde wechselt, Karte bewegt sich nicht | | | | |
| 15 | /map | Insel-Knöpfe tippen | reagieren in ≤ 100 ms sichtbar | | | | |
| 16 | /map | Zurück (Browser/Geste) | vorige Seite wie verlassen | | | | |
| 17 | Spot-Info | ein Finger | Seite scrollt, Karte bleibt | | | – | – |
| 18 | Spot-Info | zwei Finger | Karte verschieben/zoomen | | | – | – |
| 19 | Spot-Info | Rad ohne Strg | Seite scrollt, Hinweis „Strg + Scrollen“ | – | – | | |
| 20 | Spot-Info | Strg/⌘ + Rad | Karte zoomt | – | – | | |
| 21 | Spot-Info | Orte-Kachel tippen | Kachel mittig, zweiter Tipp = Maximalzoom | | | | |
| 22 | Spot-Info | Kartenart wechseln | gleiches Satellitenbild wie /map | | | | |
| 23 | beide | Tastatur: Tab, Pfeile, +/- | Fokus sichtbar, verschieben/zoomen | – | – | | |
| 24 | beide | Querformat drehen | Karte füllt neu, Auswahl bleibt | | | – | – |
| 25 | beide | Pinch auf der Seite außerhalb der Karte | Browser-Zoom, Karte unberührt | | | | |

Ausgefüllte Blätter kommen als Kommentar in den Release-PR.
