# Karte: Notfall-Runbook

Stand 2026-12-28 (Option 53 des Reifeplans). Für /map und die Spot-Info-Karte.
Bis auf die 3D-Häuser lässt sich jede Ebene ohne Codeänderung abschalten. Wo ein Neubau nötig ist, steht es dabei. Ein Neubau dauert auf Vercel etwa 3 Minuten.

## Ebenen: Schalter, Wirkung, Rückweg

| Ebene | Schalter (Vercel-Projekt surfwinddata) | Wirkung, wenn aus | Rückweg | Neubau nötig |
|---|---|---|---|---|
| Windfeld (Partikel, Pfeile, Farbe) | `WEATHER_FIELD_PUBLIC_ENABLED=false` und `WEATHER_FIELD_SIMULATED=false` | Modus „Wind“ ohne Feld, Spots bleiben | Werte zurücksetzen, Redeploy | nein, nur Redeploy |
| Simuliertes Windfeld | `WEATHER_FIELD_SIMULATED` | ohne Neon: kein Windfeld | `true` | nur Redeploy |
| Wellenfeld | `WAVE_FIELD_PUBLIC_ENABLED=false` | Modus „Wellen“ ohne Feld | `true` | nur Redeploy |
| Geländekorrektur (Server) | `TERRAIN_FLOW_ENABLED=false` | `/api/terrain-flow` antwortet 404, die Animation läuft ohne Korrektur | `true` | nur Redeploy |
| Geländekorrektur (Karte) | `VITE_TERRAIN_FLOW_URL=/terrain-flow/tf2` im `buildCommand` in `vercel.json` (R2, seit 2026-12-28) entfernen; zurück auf Vercel-Rechnen: `/api/terrain-flow/tf2` | ohne Wert fragt die Karte keine Geländekacheln mehr ab | Wert wieder eintragen | ja |
| Meeresboden und Tiefen | `VITE_DEPTH_TILES_URL` auf eine leere Version, z. B. `/map-depth/none` | „Karte“ zeigt Wasser ohne Tiefenstufen | Variable löschen (Standard `/map-depth/v2`) | ja |
| Forecast-Dateien (R2) | `VITE_FORECAST_FILES_ORIGIN` / `FORECAST_R2_*` | Spot-Forecast kommt wieder aus der API | Werte zurück | ja |
| 3D-Häuser | keiner; Notfall: in `lib/buildings/houses3d.ts` `attachHouses` früh beenden | keine Häuser, kein Umfließen | Revert | ja (Code) |
| Satellit (Esri) | keiner; Esri fällt selbst auf gröbere Stufen zurück (#202) | — | — | — |

**Grundsatz:** Erst den Schalter umlegen, dann die Ursache suchen. Ein Revert des letzten Karten-PRs mit anschließendem *Promote* der vorigen Produktion in Vercel geht schneller als jede Korrektur.

## Kosten und Grenzen

- **Täglicher Check:** Workflow „Platform usage“ (`scripts/platform_usage_monitor.py`). Er prüft alle Vercel-Hobby-Kontingente (rollierend 30 Tage, bei 100 % gesperrt) und die Größe des R2-Buckets. Ab 70 % kommt eine Issue-Mail, unter 60 % wird sie geschlossen.
- **Neon** prüft weiterhin der Workflow „Production Neon usage“ (stündlich).
- **Nicht messbar:**
  - R2-Operationen, dafür fehlt ein Cloudflare-API-Token.
  - Esri-Kacheln, sie werden ohne Schlüssel direkt im Browser abgerufen.
- **Stand 2026-12-28:** Vercel Active CPU stand bei 86 %. Größter Posten war surfwinddata mit 2,44 h, auf das Projekt dashboard entfiel 1 h. Deshalb kommen die Geländekacheln seit Option 16 von R2 statt von Vercel.

## Geländekacheln neu bauen

1. Neue Modellversion in `app/terrain_flow/__init__.py` (`VERSION`) und `TERRAIN_VERSION` im Client.
2. Workflow „Terrain flow tiles“ von Hand starten, zuerst mit einer `bbox` als Probe. Er baut in 8 parallelen Teilen und lädt nur Kacheln mit Korrektur nach `terrain-flow/<VERSION>/` hoch. Fehlende Kacheln liest die Karte als neutral.
3. Eine alte Version erst löschen, wenn keine ausgelieferte Seite sie mehr liest.

## Vor jedem Karten-Release

Checkliste und Geräteliste: [map-release-checklist.md](map-release-checklist.md).
