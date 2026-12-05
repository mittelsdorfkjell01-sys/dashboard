# Feldmatrix für Spot-Rechercheakten

Stand: 2026-12-02. Maßgeblich sind `SpotCreate`, `app.admin.constants`,
`SpotContentSource` und das kanonische Bildobjekt. Eine Rechercheakte wird mit
`python -m app.importers.spots <datei> --update-existing` validiert und importiert.

## Felder aus Prompt 1

| Recherchefeld | Exakter Speicher-/Importpfad | Erlaubte Werte / Format | Pflichtgrad |
|---|---|---|---|
| Name | `Spot.name` / `spot.name` | Text, 1–200 Zeichen | Import: Pflicht |
| Slug | `Spot.slug` / `spot.slug` | `^[a-z0-9]+(?:-[a-z0-9]+)*$`, max. 120 | Import: Pflicht |
| Alternative Namen | `Spot.editorial.aliases` / `spot.aliases` oder `spot.editorial.aliases` | Liste eindeutiger Texte | Optional; für Dublettenprüfung empfohlen |
| Wassereinstieg / Startbereich | `Spot.location` / `spot.location` | WGS84 `[lon, lat]`; intern `Geography(POINT, 4326)`. Ein strandseitiger Zugangspunkt ist zulässig, wenn er den Einstieg unmittelbar erschließt. | Import/Modell: Pflicht |
| Separater Strandzugang, Boot-Abfahrtsort und Peak-Lage | Rechercheakte und Prüfprotokoll, bei Varianten zusätzlich beschreibend unter `entry` | Separate Koordinaten mit Rolle, Quelle und Prüfmethode. Die Lage der Welle ersetzt keine Einstiegskoordinate. | Recherche, soweit relevant |
| Region | `Spot.region_id`; Rechercheakte `spot.region_slug` | vorhandener Regions-Slug; Import löst ihn zur UUID auf | Import: Pflicht |
| Sportarten | `Spot.sports` / `spot.sports` | Teilmenge `kitesurf`, `windsurf`, `wing`, `surf` | Import: mindestens 1 |
| Strandausrichtung | `Spot.facing` / `spot.facing` | Ganzzahl 0–359, Blickrichtung zum offenen Wasser | Optional, scoringrelevant |
| Beste Windrichtungen | `Spot.best_wind_directions` / gleichnamig | Liste aus `N,NNE,NE,ENE,E,ESE,SE,SSE,S,SSW,SW,WSW,W,WNW,NW,NNW` | Optional |
| Nutzbare Windsektoren | `Spot.editorial.usable_wind_directions` | `{"min":0..360,"max":0..360}` oder Liste solcher Fenster; `"n/a"` nur wenn nachweislich unzutreffend | Optional, scoringrelevant; das offene Editorial-JSON validiert die Form derzeit nicht streng |
| Nutzbare Swellsektoren | `Spot.editorial.usable_swell_directions` | wie Windsektoren | Optional; nur `surf`, scoringrelevant |
| Windtyp | `Spot.editorial.wind_type` | fachlich `thermal` oder `synoptic` | Optional; nicht setzen, wenn beide Systeme relevant sind |
| Tide | `Spot.editorial.tide` | `{"dependence": bool, "window":[0.0..1.0,0.0..1.0]}`, Freitext oder `"n/a"`; Fenster ist normierter Tidenstand, nicht Meter | Optional; kein aktueller Live-Blocker |
| Gewässertyp | `Spot.water_type` / `spot.water_type` | Liste aus `ocean`, `sea`, `lake`, `lagoon` oder `n/a` | Live-Pflicht |
| Untergrund | `Spot.bottom_type` / `spot.bottom_type` | Liste aus `sand`, `rock`, `reef`, `mixed`, `n/a`; `mixed` nicht mit Einzelwerten kombinieren | Live-Pflicht |
| Niveau | `Spot.level` / `spot.level` | Liste aus `beginner`, `advanced`, `expert`, `competition`, `n/a` | Live-Pflicht |
| Wassercharakter | `Spot.water_character` / gleichnamig | Liste aus `flach`, `chop`, `welle_klein`, `welle_gross`, `tiefes_wasser`, `n/a` | Live-Pflicht |
| Stil | `Spot.style` / `spot.style` | Liste aus `freeride`, `freestyle`, `big_air`, `wave_riding`, `wavekite`, `n/a`; `wavekite` wird bei `kitesurf` + `surf` automatisch synchronisiert | Empfohlen |
| Facilities | `Spot.facilities.<kind>` / `spot.facilities.<kind>` | `{"available": bool, "note"?: text}`; Kinds `parking`, `shower`, `toilet`, `changing`, `food`, `school`; fehlend = unbekannt | Empfohlen |
| Beschreibung | `Spot.editorial.description` / `spot.description` oder `spot.editorial.description` | Sachliche Prosa mit belegten Informationen zur Lage, Ausrichtung, Wasser- und Wellenart, Dünung, Wind, Tide, Untergrund, Teilbereichen, Einstieg, Saison und Infrastruktur. World-Class als Richtwert 600–1.000 deutsche Zeichen in 5–8 Sätzen, bei geringerer Quellenlage kürzer mit Recherchevermerk. | Live-Pflicht |
| Sicherheitshinweis | `Spot.editorial.safety_notice` / `spot.editorial.safety_notice` | Text bis 2.000 Zeichen mit eigenen Feldquellen. Untergrund am Einstieg, Betrieb am Spot, Strömung, Bootsverkehr und Regeln bei Beleg benennen. Offene Gefahren nicht als ausgeschlossen darstellen. | Optional für die technische Freigabe, für die Pilotredaktion recherchiert |
| Englische Beschreibung und Sicherheitshinweis | `Spot.editorial.description_en`, `Spot.editorial.safety_notice_en` / gleichnamig unter `spot.editorial` | Vollständige Übersetzung mit denselben Fakten in derselben Reihenfolge, im selben Schreibvorgang gespeichert | Bestandteil der Sprint-Recherche |
| Konfidenz-Override | `Spot.editorial.confidence_override` | `hoch`, `mittel`, `niedrig` | Optional; intern, öffentlich herausgefiltert |
| Kategorie | `Spot.editorial_classification` / gleichnamig | aktuell `world_class`, `worth_trip` oder `null` | Optional. Belegte Spots unterhalb der Worth-a-Trip-Schwelle als Entwurf mit leerer Kategorie und Feldbeleg zur Begründung führen. |
| Lebenszyklus | `Spot.status` | `draft`, `published`, `archived`; Import erzeugt/aktualisiert nur `draft` | Durch Schreibweg gesetzt |
| Inhaltsreife | `Spot.content_status` | `unreviewed`, `in_review`, `verified`, `review_due`, `conflict` | Default `unreviewed`; getrennt von Veröffentlichung |

## Varianten

Speicherpfad ist `Spot.variant_conditions.<variant>.<feld>`, in der Rechercheakte
`spot.variant_conditions`. Erlaubte Varianten sind ausschließlich
`windsurf:fin`, `kitesurf:classic` und das sportübergreifende `foil`. Für `wing`
und `surf` gibt es derzeit keinen eigenen Variantenblock.

| Variantenfeld | Werte / Format | Pflichtgrad |
|---|---|---|
| `suitability` | `geeignet`, `eingeschraenkt`, `ungeeignet`, `unbekannt`; fehlender Block = unbekannt | Optional |
| `wind_directions` | Liste von Gradpaaren `[[from,to], ...]`, je Wert 0–360 | Für angebotene Variante empfohlen |
| `usable_depth_m` | nichtnegative Zahl oder `n/a` | Für angebotene `foil`-Variante empfohlen |
| `tide` | Text oder `n/a` | Optional |
| `entry` | Text oder `n/a` | Optional |
| `launch_area` | Text oder `n/a` | Optional |
| `hazards` | Text oder `n/a` | Optional; nicht in die Reisebeschreibung mischen |
| `local_rules` | Text oder `n/a` | Optional |
| `level` | Liste aus `beginner`, `advanced`, `expert`, `competition`, `n/a` | Optional |
| `discipline` | Liste aus `freeride`, `freestyle`, `big_air`, `wave_riding`, `wavekite`, `n/a` | Optional |
| `notes` | Text oder `n/a` | Optional |

## Bilder und Quellen

| Inhalt | Exakter Pfad | Format / Verhalten | Pflichtgrad |
|---|---|---|---|
| Headerbild | `Spot.image` / `spot.image` | Pflicht-Rechtefelder `url`, `source`, `license`, `credit`; zusätzlich u. a. `license_url`, `credit_url`, `provider`, `external_id`, `source_page`, `retrieved_at`, `delivery`, `width`, `height`, `focal`, `focal_mobile`, `role=hero` | Live-Pflicht; für Draft optional |
| Desktop-Ausschnitt | `Spot.image.focal` | `{x,y}` in Prozent 0–100; Default Mitte | Optional |
| Mobile-Ausschnitt | `Spot.image.focal_mobile` | `{x,y}` in Prozent 0–100; fehlt = Desktop-Fokus | Optional |
| Community-/redaktionelle Galerie | `SpotImage`-Zeile, Zuordnung über `spot_id`; `MediaUsage.role=gallery` | getrennt vom Header; Status `pending`, `approved`, `published_hero`, `rejected`, `removed`; eigene Credit-/Lizenzfelder | Optional |
| Feldquelle | `SpotContentSource` / `sources[]` | `field_path`, HTTP(S)-`url`, `title`, `checked_at` mit Zeitzone; optional `publisher`, `note`; Status `unreviewed`, `verified`, `rejected`, `conflict` | Für manuelle Gegenprüfung pro belegtem Feld erforderlich |

Die öffentliche Galerie zeigt Credit, Quelle und Lizenz in der Lightbox direkt am
Bild. CC BY und CC BY-SA sind damit technisch verwendbar, sofern alle
Attributionsfelder vollständig gespeichert werden.

## Felder aus Prompt 1 ohne aktuelles Modellfeld

- `facilities.camping`: kein erlaubter Facility-Key. Camping bleibt als belegte
  Rechercheinformation in der Akte bzw. Quellnotiz und darf nicht in
  `Spot.facilities` importiert werden.
- `worth_checking_out`: kein erlaubter aktueller Kategorie-Wert.
- Eigene Varianten `wing` und `surf`: nicht modelliert; gemeinsame Angaben
  bleiben auf Spot-Ebene, variantenspezifische Details im Recherchematerial.
- Ein gleichzeitiger thermischer und synoptischer Windtyp ist nicht strukturiert
  darstellbar; bei gemischten Systemen bleibt `editorial.wind_type` leer und die
  Differenzierung in Quellen/Notizen.
