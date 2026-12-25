# Vorhersagen als Dateien aus Cloudflare R2 (Neon bleibt gratis)

Stand 2026-12-25.

## Entscheidung

- **Anlass:** Neon Free erlaubt 5 GB Datenverkehr im Monat. Ein Vorhersage-Snapshot
  ist ausgelesen ~0,6 MB groß. Zum Start sollen ~800 Spots Vorhersagen bekommen.
  Über die Datenbank wären das grob 100–500 GB im Monat.
- **Gewählt (Nutzerentscheidung):** Öffentliche Vorhersagen kommen als fertige
  Dateien aus Cloudflare R2. Neon bleibt im Gratis-Tarif. Vor jedem Limit gibt es
  eine Mail.
- **Auswirkungen:**
  - Die Spot-Seiten lesen keine Vorhersage mehr aus Neon.
  - Die Landing-Reihen lesen pro Spot nur noch die vorberechneten guten Stunden
    (wenige hundert Bytes statt ~36 KB).
  - Die API bleibt als Rückfall für fehlende oder zu alte Dateien.

## Ablauf

1. Der Job `Spot Forecast Refresh` (alle 6 h) veröffentlicht je Spot einen Snapshot in Neon.
   - Er speichert daneben `internal.landing`: die guten Stunden der Landing-Regel.
   - Er lädt zwei Dateien in den R2-Bucket:
     - `v1/{spot}.json`: aktuelle Stunden für die Kartenhinweise;
     - `v2/{spot}.json`: die vollständige 10-Tage-Vorhersage, identisch mit `GET /spots/{id}/forecast`.
2. Die Seite liest `https://surfwinddata.com/forecast-files/v2/{spot}.json`.
   - Eine Weiterleitung in `vercel.json` holt die Datei aus dem öffentlichen
     Bucket-Link (`pub-….r2.dev`), und das Vercel-CDN hält sie 5 Minuten vor.
   - Weil die Datei von derselben Adresse wie die Seite kommt, braucht es keinen
     DNS-Umzug und keine CORS-Regel. Eine eigene Cloudflare-Domain würde voraussetzen,
     dass `surfwinddata.com` bei Cloudflare liegt; heute liegt sie bei Vercel.
3. Ist die Datei fremd, unvollständig oder älter als `valid_until + 12 h`, fragt die Seite die API.

## Kosten und Gratis-Grenzen (Schätzung für 800 Spots)

| Dienst | Gratis-Grenze | Verbrauch |
|---|---|---|
| Neon Datenverkehr | 5 GB/Monat | ~3–4 GB, davon ~2,8 GB Grundverbrauch ohne Vorhersagen |
| Neon Rechenzeit | 100 CU-h/Monat | ~35–50 |
| R2 Schreibvorgänge | 1 Mio./Monat | ~200.000 (800 × 2 Dateien × 4 Läufe × 31 Tage) |
| R2 Lesevorgänge | 10 Mio./Monat | gering, die meisten Abrufe beantwortet das Vercel-CDN |
| R2 Speicher | 10 GB | < 0,1 GB |
| Vercel Datenverkehr | 100 GB/Monat (Hobby) | ~26 KB komprimiert pro Spot-Aufruf |

`FORECAST_R2_ATTEMPTS_PER_HOUR` (Standard 2500) deckelt die R2-Zugriffe pro Stunde.

## Warnungen per Mail

Warnungen kommen als GitHub-Issue, das den Repo-Inhaber erwähnt (`scripts/ops_alert.py`).
GitHub schickt dazu eine Mail.

- **Neon-Limit zu 75 % und zu 90 % erreicht:** je eine Mail pro Monat (Workflow „Production Neon usage“, stündlich).
- **Vorhersagen 13 h ohne erfolgreichen Lauf:** Mail. Das Issue schließt sich selbst, sobald ein Lauf wieder klappt.
- **Lauf von „Spot Forecast Refresh“ fehlgeschlagen:** Mail. Der nächste erfolgreiche Lauf schließt das Issue.

Ankommen müssen die Mails über GitHub: Settings → Notifications → „Participating, @mentions“ per E-Mail.

## Einmalige Einrichtung

1. Ein kostenloses Cloudflare-Konto anlegen und unter **R2** freischalten.
   Cloudflare verlangt dafür meines Wissens eine Zahlungsmethode, auch für das Gratis-Kontingent.
2. Einen Bucket anlegen, z. B. `surfwinddata-forecast` (Standort Europa).
3. Bucket → Settings → **Public Development URL** aktivieren. Den Link
   `https://pub-<id>.r2.dev` notieren.
4. R2 → **Manage API tokens** → Token mit „Object Read & Write“ nur für diesen Bucket.
   Access Key ID, Secret und den S3-Endpunkt `https://<account-id>.r2.cloudflarestorage.com` notieren.
5. Bei GitHub (Repo → Settings → Secrets and variables → Actions) eintragen:
   - Variablen: `FORECAST_R2_BUCKET`, `FORECAST_R2_ENDPOINT`;
   - Secrets: `FORECAST_R2_ACCESS_KEY_ID`, `FORECAST_R2_SECRET_ACCESS_KEY`.
6. In `vercel.json` vor der letzten Weiterleitung `"/(.*)"` eintragen:
   `{"source":"/forecast-files/:path*","destination":"https://pub-<id>.r2.dev/:path*"}`.
   Im `buildCommand` `VITE_FORECAST_R2_ENABLED=true` setzen.
7. Die Verbindung prüfen: Actions → **Forecast R2 check** → „Run workflow“
   (oder lokal `python -m scripts.forecast_r2_bootstrap https://pub-<id>.r2.dev`).
   Wenn beide Zeilen „OK“ zeigen, kann die Seite aus R2 lesen.

**Stand 2026-12-26:** Bucket `surfwinddata-forecast`, öffentlicher Link
`https://pub-7a9c45d26b2f4d1aafb00e3687952a73.r2.dev`, Weiterleitung eingetragen.
`VITE_FORECAST_R2_ENABLED` bleibt aus, bis der erste Vorhersage-Lauf Dateien
geschrieben hat (frühestens 1.1.2027, solange Neon im Dezember gesperrt ist).
Sonst würde jede Spot-Seite erst eine fehlende Datei anfragen und dann die API.

Ohne die Schritte 5 und 6 läuft alles wie bisher über die API.
