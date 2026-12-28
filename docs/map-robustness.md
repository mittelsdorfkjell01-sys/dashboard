# Karte: Verhalten bei Fehlern

Stand 2026-12-28. Robustheit, Optionen 1 und 3 bis 8 des Reifeplans. Option 2, die Wassermaske in der Hauptkarte, kommt in einem eigenen PR. Gilt für /map, Teile davon auch für die Spot-Info-Karte.

| Fall | Verhalten | Wo | Test |
|---|---|---|---|
| WebGL-Kontext verloren (iOS bei Speicherdruck, App-Wechsel) | MapLibre baut den Stil neu. Feld, Partikel, Pfeile und Wassermaske verwerfen ihre toten GL-Objekte (`contextLost()`) und bauen in `onAdd` neue | `PublicMap` (`webglcontextlost`), die drei Layer, `WaterMaskTexture` | e2e „after a lost WebGL context …“ (prüft `gl.isProgram` im neuen Kontext) |
| Kachel lädt nicht | Eine Abrufhilfe für alle Quellen (`lib/tileFetch.ts`): 404 = gibt es nicht (wird gemerkt); Netzfehler, 5xx und 429 = noch zweimal nach 300 und 900 ms, dann nicht gemerkt; Abbruch sofort. Geländekacheln werden nach einem Fehler 10 s lang als neutral gelesen, dann erneut abgerufen | Gelände, Feld, Meeresboden (Relief, Meer), Häuser; Esri mit denselben Pausen | `tileFetch.test.ts`, `terrainFlow.test.ts` |
| Funkloch nach dem Laden | Spots und Feld bleiben stehen. Statt einer Fehlerkarte erscheint die Zeile „Offline · Stand hh:mm“ | `PublicMap`, `lib/useOnline.ts` | e2e „offline after loading …“ |
| Fehlertexte | Feste übersetzte Sätze je Fehlerart, die technische Ursache geht nur in die Konsole | `public-map/mapErrors.ts` | `mapErrors.test.ts` (DE und EN, keine Systemwörter) |
| Viele Wechsel | Nach 50 Wechseln wächst der Speicher der App nicht, die GPU-Texturen höchstens um den Kachel-Cache | `lib/styleRelease.ts` | e2e „50 switches …“ |
| Ohne GPU (SwiftShader, llvmpipe) | Leichte Stufe: Pfeile mit Farbfläche statt Partikeln, keine Häuser. Die Partikel lassen sich unter Ebenen einschalten. Gemessen bei 1280 × 800: Partikel 365 ms pro Bild, Pfeile 18 ms | `mapStyle.isLightTier` | e2e „without a GPU …“ |
| Späte Antwort | Jede Anfrage hat ihr eigenes `AbortController`-Signal. Antworten eines abgebrochenen Abrufs werden verworfen, für Feld, Punkt-Forecast, Manifest und Spot-Forecast | `PublicMap`, `pointForecast`, `useFieldManifest` | e2e „a late answer …“ |
| Abgelaufenes Wellenfeld | Der Server liest kein Feld mehr aus, dessen letzte Stunde über 1 h zurückliegt. Vorher kostete jeder Tipp 15 s Funktionszeit (Lauf vom 19.11.). Der Wind erscheint, ohne auf die Wellen zu warten | `app/api/weather_fields.py` (`field_has_ended`), `pointForecast.ts` | `test_weather_field_ended.py` |

## MapLibre-Lecks (6.22)

Mit `setStyle(…, { diff: false })`, wie /map es beim Wechsel der Kartenart nutzt, bleiben Texturen zurück:

- `Style.destroy()` löscht die Textur des Linienmuster-Atlas nicht.
- `color-relief`-Ebenen (Meeresboden) haben kein `onRemove`, ihre zwei Farbrampen-Texturen bleiben.

`releaseStyleTextures(map)` gibt beides vor jedem Stilwechsel frei. Der Zugriff geht auf MapLibre-Interna und ist abgesichert: Fehlen die Felder, passiert nichts. Gemessen nach 10 Kartenart-Wechseln: ohne Abhilfe +20 Texturen, mit ihr höchstens +6 (Kachel-Cache).

Die Spot-Info-Karte schaltet die Kartenart über die Sichtbarkeit innerhalb eines Stils um und ist davon nicht betroffen. Der gemeinsame Kartenkern (Option 44) soll das für beide Karten so machen. Danach entfällt die Abhilfe.

## Testschalter

- `window.__swdMapTest`: e2e bekommt `window.__swdMap`, die Karte.
- `window.__swdFullTier`: die volle Stufe auch ohne GPU. Die CI rendert ohne GPU; nur Specs über Partikel oder Häuser setzen ihn.
