# DB-Struktur: Punkt 3 (Forschungstabellen) und Punkt 5 (wachsende Protokolle)

Stand 18.12.2026 · Grundlage: Prod-Metadaten (nur Zeilenzahlen/Größen/Zeitstempel), Code auf `origin/main` · Ziel: weltweit, Tausende Spots, ~10.000 Nutzer/Jahr

---

## Punkt 3 – Forschungs- und Pipeline-Tabellen zwischen den Produktdaten

### Befund

- **120 Tabellen, 116 MB.** Davon gehören grob:

| Bereich | Tabellen | davon leer (nie beschrieben) | Größe |
|---|---|---|---|
| Produktkern (Spots, Regionen, Bilder, Inhalte, Konten, UGC, Trips, Gear, Admin) | ~50 | ~20 (normal: noch keine Nutzer) | ~12 MB |
| Forecast-Ausspielung (Snapshots, Jobs, Profile, Scoring, Klimatologie) | ~12 | ~3 | ~15 MB |
| Wetterfelder (Karte Wind/Wellen) | 6 | 1 | ~20 MB |
| **Forschung / Verifikation** (Stationen, Beobachtungen, Shadow-Studien, Live-Wind-Holdouts, Sektor-Builds, Geodaten, Exact-Model, V3-Klimatologie) | **~45** | **~30** | **~49 MB** |
| PostGIS-System (`spatial_ref_sys`) | 1 | – | 7 MB |

- Die größte Tabelle der ganzen DB ist Forschung: `weather_forecast_samples` mit 40 MB (34 %) und 107k Zeilen.
- **Die Forschung ist im Live-Pfad gekoppelt, also mehr als nur Ballast:**
  - Die öffentliche Spot-Seite (Live-Wind) liest bei jedem Aufruf `weather_stations`, `weather_observations` und `weather_station_model_residuals` (`app/live/live_wind.py`).
  - Jeder Forecast-Abruf schreibt `weather_forecast_samples` (`app/live/service.py`).
- `playing_with_neon` ist eine Neon-Demotabelle. Sie ist in keinem Code und keiner Migration vorhanden.
- Viele Forschungs-Pipelines stehen still: Stationsimport zuletzt am 01.10., Wetterfeld-Assets zuletzt am 19.11.

### Optionen

| | Was | Aufwand | Risiko | Nutzen | Bewertung |
|---|---|---|---|---|---|
| **A** | Aufräumen: `playing_with_neon` löschen; leere Tabellen inventarisieren und nachweislich toten Code samt Tabelle entfernen | ½–1 Tag | klein | Übersicht, weniger Migrationen und Tests | ✅ sofort |
| **B** | Eigene Postgres-Schemas `research` und `ops` (`ALTER TABLE … SET SCHEMA`, Modelle mit `schema=`); dieselbe DB, Joins bleiben möglich | 1–2 Tage | mittel (Roh-SQL mit Tabellennamen, Alembic) | klare Grenze, Rechte und Aufräumregeln pro Schema, Größe pro Bereich sichtbar | ✅ empfohlen |
| **C** | Forschung in eine eigene Datenbank (eigenes Neon-Projekt); die Ausspielung liest nur noch **veröffentlichte Ergebnisse** (z. B. Live-Wind-Korrektur als vorberechnete Tabelle oder Datei) | 1–2 Wochen | mittel–hoch | Forschungsjobs können Transfer und Compute des Produkts nicht mehr aufbrauchen; Live-Pfad unabhängig von Rohdaten | ⏳ erst bei Auslöser |
| **D** | Nichts ändern | 0 | – | – | ❌ bei weltweitem Ausbau wächst die Forschung mit |

**Auslöser für C:**
- Forschungsjobs laufen wieder regelmäßig, **oder**
- sie verursachen mehr als ~1 GB Transfer im Monat, **oder**
- Live-Wind soll außerhalb Europas laufen.

**Empfehlung:**
- A sofort, danach B.
- Bei B gleich den Live-Pfad entkoppeln: Live-Wind liest eine kleine veröffentlichte Ergebnistabelle statt Residuen und Beobachtungen. Das ist die halbe Arbeit von C, aber ohne zweite DB.

---

## Punkt 5 – Protokolle ohne funktionierende Aufräumregel

### Befund

| Tabelle | Zeilen | ältester Eintrag | Regel im Code | läuft sie? |
|---|---|---|---|---|
| `recommendation_log` | 2.366 | 23.09. | 30 Tage | ❌ nie: nur im Forecast-Worker, der seit 12.12. vom Transfer-Wächter blockiert ist |
| `user_events` | 1.165 (wächst täglich) | 23.09. | 180 Tage (anonym) | ❌ nie: `scripts/cleanup_personal_data.py` hat keinen Zeitplan |
| `weather_forecast_samples` | 107k / 40 MB, ~1,5k pro Tag | 08.10. | 120 Tage (Minimum im Code: 120) | ⚠️ nur über einen manuellen Workflow |
| `weather_field_assets` | 27k / 19 MB | 14.11. | letzte 3 Läufe | ⚠️ nur wenn der Feld-Worker läuft |
| `spot_audit`, `moderation_audit`, `spot_content_sources`, `tide_profile_revisions` | klein | – | keine | ✅ bewusst: Prüf- und Herkunftsnachweise behalten |

**Hochrechnung weltweit (5.000 Spots, ~100× heute), wenn nichts passiert:**
- `weather_forecast_samples`: ~150k Zeilen pro Tag; bei 120 Tagen etwa **18 Mio. Zeilen / ~7 GB**.
- `recommendation_log` und `user_events` wachsen mit den Nutzern. Bei 10k Nutzern im Jahr ist das klein (< 1 GB im Jahr), aber ohne Ende.

### Optionen

| | Was | Aufwand | Risiko | Nutzen | Bewertung |
|---|---|---|---|---|---|
| **A** | Ein täglicher `maintenance`-Workflow ruft **alle vorhandenen** Aufräumfunktionen auf (Betriebs-Historie, Forecast-Samples, personenbezogene Daten, Wetterfeld-Läufe). Er läuft unabhängig vom Forecast-Worker; der Transfer-Wächter blockiert ihn nicht, weil Löschen kaum Transfer kostet | ½ Tag | klein | die bestehenden Regeln greifen endlich | ✅ sofort |
| **B** | **Aufbewahrungs-Register:** Jede wachsende Tabelle steht mit Regel oder „behalten“ und Begründung in einer Liste. Ein Test schlägt fehl, wenn eine neue Tabelle ohne Eintrag dazukommt. Der Neon-Monitor zeigt die Top-Tabellen nach Größe | 1 Tag | klein | so etwas kann nicht wieder passieren | ✅ empfohlen |
| **C** | `weather_forecast_samples` ausdünnen: ein Sample pro Modelllauf statt pro Cache-Abruf, nur Stunden, die verifiziert werden, und weltweit nur Spots mit Messstation in der Nähe | 1–2 Tage | mittel (Verifikation braucht genug Daten) | −80–95 % Wachstum | ✅ vor dem weltweiten Ausbau |
| **D** | Monats-Partitionen (native Postgres-Partitionierung) für Samples und Logs: Löschen per `DROP PARTITION`, ohne Aufblähen der Tabelle | 2–3 Tage | mittel | lohnt erst ab Millionen Zeilen | ⏳ bei Auslöser (> 5 Mio. Zeilen) |
| **E** | Logs aus Postgres auslagern: `user_events` in ein Analytics-Tool, `recommendation_log` täglich als Datei nach R2 | 2–4 Tage | mittel (DSGVO, neues Tool) | DB enthält nur noch Produktzustand | ⏳ optional, sobald echte Auswertungen gebraucht werden |

**Empfehlung:** A + B sofort, C vor dem weltweiten Ausbau, D und E erst bei Auslöser.

---

## Vorgeschlagene Reihenfolge

1. **P5-A:** täglicher Aufräum-Workflow (½ Tag)
2. **P3-A:** `playing_with_neon` und tote leere Tabellen entfernen (½–1 Tag, Prod-Änderung nur mit Backup + Freigabe)
3. **P5-B:** Aufbewahrungs-Register + Test (1 Tag)
4. **P3-B:** Schemas `research` / `ops`, Live-Wind liest ein veröffentlichtes Ergebnis (2–3 Tage)
5. **P5-C:** Forecast-Samples ausdünnen (1–2 Tage, vor dem weltweiten Ausbau)
6. **P3-C, P5-D, P5-E** erst bei ihren Auslösern

## Offene Fragen an dich

- Dürfen leere Forschungstabellen samt Code entfernt werden, wenn kein Workflow sie mehr nutzt? Oder sollen sie für spätere Studien stehen bleiben?
- Wie lange sollen `recommendation_log` und `user_events` gehalten werden? Heute gilt 30 bzw. 180 Tage.
- Soll Live-Wind außerhalb Europas überhaupt kommen? Davon hängt ab, ob Variante C nötig wird.

---

## Umsetzungsstand (18.12.2026, Branch `feat/db-structure-scale`)

| Punkt | Stand | Wo |
|---|---|---|
| P5-A täglicher Aufräumlauf | ✅ umgesetzt | `scripts/maintenance_retention.py`, `.github/workflows/maintenance-retention.yml` (03:40 UTC, ohne Transfer-Wächter); Media-Cache-Sweep kam dazu (lief seit dem Ende der Vercel-Crons auch nicht mehr) |
| P5-B Register + Test | ✅ umgesetzt | `app/db/retention_registry.py`, `tests/test_retention_registry.py`; Größen pro Schema + Top-10 im täglichen Lauf statt im stündlichen Neon-Monitor (der würde sonst stündlich die Compute wecken) |
| P5-C Samples ausdünnen | ✅ umgesetzt (Teil) | Bereits vorhanden: nur Spots mit Station, 6-h-Raster. Neu: ab 48 h Vorlauf nur jede 3. UTC-Stunde (~−50 % Zeilen). Wachstum hängt damit an der Zahl der Stationen, nicht der Spots |
| P3-A Aufräumen | ✅ `playing_with_neon` (in 0107) | Leere Forschungstabellen **nicht** gelöscht: 63 von 120 Prod-Tabellen sind leer, die Forschungs-Tabellen gehören zur WP1–WP6-Windkette (wartet auf Stationen/Raster), also nicht tot |
| P3-B Schemas | ✅ umgesetzt | Migration `0107_research_ops_schemas`: 41 Tabellen → `research`, 6 → `ops`; Modelle mit `schema=`; zwei Evidenz-Skripte qualifiziert; Migrationstests über `tests/schema_inspect.py` |
| P3-B Live-Wind entkoppeln | ⏳ zurückgestellt | Prod: `weather_observations` und `weather_station_model_residuals` sind leer, Live-Wind liefert also nur die Modellbasis (Redis-gecacht). Eine veröffentlichte Ergebnistabelle lohnt erst, wenn Messdaten fließen (Auslöser wie P3-C) |

**Offene Schuld laut Register (`DEBT`):** Forschungs-Zeitreihen, Wetterfeld-Zeilen (Objekte werden gelöscht, Zeilen bleiben), Tiden, Benachrichtigungen. Alle sind heute klein oder leer.

**Rollout (nur mit Freigabe), ohne Ausfall:**
1. Neon-Backup-Branch von `production` (Slot freimachen: alten `preview/*`-Branch löschen)
2. `alembic upgrade 0107_research_ops_schemas` mit DIRECT-URL – der live laufende alte Build arbeitet weiter (Spalte `spots.climatology` bleibt, `search_path` findet `research`/`ops`); nur `/health` meldet „outdated“
3. PR #148 mergen, Vercel-Deploy abwarten
4. `alembic upgrade head` (0108 übernimmt Nachzügler-Änderungen und löscht die alte Spalte)
5. `python -m scripts.rebuild_season_index --all` (46 Spots, ~1 min)
6. `/health` → `ok`, Workflow „Database Retention“ einmal manuell starten

Geprobt am 18.12. an einer Kopie der lokalen DB: alter Build gegen 0107 (Lesen + Event schreiben), neuer Build gegen 0107 und 0108, Rückweg bis 0105 und wieder hoch.
