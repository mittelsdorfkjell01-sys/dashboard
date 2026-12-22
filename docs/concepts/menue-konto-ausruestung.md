# Konzept: Menü, Gast-Nutzung, Profil und Ausrüstung

Stand: 13. Dezember 2026. Dies ist ein Produkt-, UI- und Datenkonzept, keine
Implementierung. Es gilt für die öffentliche Seite, zuerst für das Handy.
Die Desktop-Variante des Menüs bleibt vorerst, wie sie ist. Die Entscheidungen
stammen aus der Abstimmung vom 11. Dezember 2026. Die Übersicht als Diagramm:
https://claude.ai/artifact/CzW6Fq4hL6VRB8rQSKR54N

---

## Nachtrag vom 22. Dezember 2026 (geht den Abschnitten unten vor)

**Umgesetzt (Handy, `components/MobileMenu.tsx`):**

- Das Menü ist reine Navigation. Jeder Punkt öffnet eine eigene Seite.
- Punkte: Anmelden (Gast) · Profil und Ausrüstung (Konto) · Gespeichert ·
  Reiseplaner (ausgegraut, „bald“) · Einstellungen · Dunkler Modus · Spot vorschlagen.
- Kontakt, Daten & Fragen, Fehler melden, Impressum und Datenschutz stehen
  **nicht** im Menü. Sie sind über den Footer erreichbar („Fehler melden“ über
  Kontakt). Das ersetzt 2.3.
- Der Dunkelmodus-Schalter steht im Menü und zusätzlich in den Einstellungen.

**Ebenfalls umgesetzt (Seiten hinter dem Menü, Branch `feat/menu-pages`):**
Speichern und Vorschlagen ohne Konto, eigene Listen, das neue Profil und die
neue Ausrüstung. Abweichungen und Klärungen:

- Die alten Setup-Felder (Heimatort, Entfernung, Wochentage, Mindesttemperatur
  des Wassers, Untergrund) sind ausgeblendet, die Daten bleiben. Später
  entscheiden, ob die Funktion zurückkommt.
- Die Wunschbedingungen sind aus den Einstellungen heraus, die Daten bleiben.
  Offen: wie sie unter „Benachrichtigungen“ gelöst werden.
- Fotos (Profilbild, Ausrüstung) kommen später.
- Das Gewicht steht nur in der Kitesurfen-Karte des Profils, mit einem Satz, wozu
  es dient. Andere Sportarten nutzen es nicht.
- Die Vergleichstabelle auf „Gespeicherte Spots“ ist entfallen.

**Die Entscheidungen dazu im Einzelnen:**

- Gespeicherte Spots und „Spot vorschlagen“ für Gäste (2.4 und 3).
- Gespeicherte Spots zeigen Name, Bild und aktuellen Wind. Neben „Alle
  gespeicherten“ gibt es freiwillige eigene Listen, auch für Gäste.
- Safari löscht die Liste wirklich (am iPhone getestet). Deshalb ein Hinweis
  beim ersten Speichern und einmalig einer nach dem Löschen; das Merk-Cookie
  setzt der Server.
- Das Profil bekommt Name, Sportarten, Gewicht, Level, Vorlieben (Stil, Wasser),
  besuchte Spots und optional ein Bild. Die Reiseart entfällt. Der Name ist nur
  dort änderbar, nicht in den Einstellungen.
- Die Ausrüstungsseite zeigt zuerst die Sportarten. Darin stehen die Teile,
  gruppiert nach Art (Kites, Boards, Foils …), und dort wird hinzugefügt. Das
  ersetzt den Filter und die Gruppierung aus 6.4.
- Ausrüstung hinzufügen: passende Art, Katalog oder eigenes Produkt
  (bleibt privat), Größe. Ein Teil kann mehreren Sportarten dienen. Kleidung und
  Schutz sind eine eigene Kachel ohne Sportart.

**Vertagt:** das Menü am PC, die Funktion des Reiseplaners, Produktvorschläge
für den Katalog.

---

## 0. Grundsatz

> **Alles, was ohne Speichern funktioniert, geht ohne Konto. Ein Konto braucht
> man nur, um etwas dauerhaft zu behalten.**

Daraus folgen drei Regeln:

1. **Das Menü zeigt nur, was im aktuellen Zustand funktioniert.** Kein Eintrag
   führt nur auf die Anmeldeseite. Ein Gast sieht „Ausrüstung“ also gar nicht,
   statt nach dem Tippen zur Anmeldung umgeleitet zu werden. Solche Lockvögel
   wirken unseriös, und wir ärgern uns selbst darüber.
2. **Die Anmeldung kommt erst, wenn jemand etwas behalten will.** Sie kommt
   nicht schon beim Öffnen, sondern erst bei „Speichern“, „Teilen“ oder „Kopieren“.
3. **Was ein Gast angelegt hat, geht beim Anmelden nicht verloren.** Es wird
   ins Konto übernommen.

---

## 1. Heutiger Stand (Code, 13.12.2026)

| Bereich | Heute | Datei |
|---|---|---|
| Burger-Menü | Große Zeilen: Profil, Mein Setup, Gespeicherte Spots, Einstellungen. Die ersten drei gibt es nur angemeldet; ein Gast sieht stattdessen „Anmelden“. Kleine Links: Kontakt, Daten & Fragen, Fehler melden. Unten eine Foto-Kachel „Spot vorschlagen“, die einen Gast über die Anmeldung führt. | `frontend/src/components/AccountMenu.tsx` |
| Mein Setup | Eine Seite für Gewicht, Level, Stil, Reiseart **und** Quiver (Ausrüstung) je Sportart | `pages/account/MeinSetup.tsx`, `QuiverEditor.tsx` |
| Gespeicherte Spots | Nur mit Konto (`/account/favorites`). Im Code und in Texten heißt es teils noch „Favoriten“. | `pages/account/Favoriten.tsx` |
| Ausrüstung (Daten) | `gear_items` mit **genau einer** Sportart pro Teil (`sport`), Art (`kind`), Größe, Boardtyp, optional ein Katalogeintrag | `app/models/rider.py` |
| Gerätekatalog | Marken, Produkte, Versionen, Größen- und Farbvarianten | `app/models/gear.py` |
| Impressum, Datenschutz | Nur im Footer | `components/Footer.tsx` |

---

## 2. Das neue Burger-Menü (Handy)

### 2.1 Abgemeldet

**Große Zeilen**
1. Anmelden
2. Gespeicherte Spots
3. Einstellungen

### 2.2 Angemeldet

**Große Zeilen**
1. Profil
2. Ausrüstung *(ersetzt „Mein Setup“)*
3. Gespeicherte Spots
4. Einstellungen

### 2.3 Fuß des Menüs (in beiden Zuständen gleich)

- **Kleine Links:** Kontakt · Daten & Fragen · Fehler melden · Impressum · Datenschutz.
  Impressum und Datenschutz kommen neu dazu, weil der Footer auf dem Handy
  hinter dem Menü kaum erreichbar ist.
- **Kachel „Spot vorschlagen“:** bleibt, wird aber **etwa halb so hoch** wie
  heute, damit fünf Zeilen, die Links und die Kachel ohne Scrollen passen.
  Gäste können einen Spot **ohne Konto** vorschlagen (siehe 2.4).

### 2.4 Spot vorschlagen ohne Konto

- Ein Gast füllt das Formular aus und sendet es ab, ohne Anmeldung.
- Ein **optionales** E-Mail-Feld ist für Rückfragen da. Es gibt keine Bestätigungsmail.
- Spamschutz ist unsichtbar: ein Honeypot-Feld und ein Rate-Limit pro IP.
  Ein Captcha gibt es nicht.
- Vorschläge von Gästen landen in derselben Moderation wie heute. Dort sind sie
  als „Gast“ markiert, mit E-Mail, falls angegeben.
- Ist man angemeldet, entfällt das E-Mail-Feld. Der Vorschlag hängt dann wie
  heute am Konto.

Abmelden, Dunkelmodus und Sprache bleiben in den Einstellungen.

---

## 3. Gespeicherte Spots ohne Konto

### 3.1 Verhalten

- Ein Gast tippt auf „Spot speichern“. Der Spot wird **im Browser** gespeichert
  (`localStorage`) und sofort angezeigt, ohne Anmeldung.
- Beim **ersten** Speichern erscheint einmalig ein kurzer Hinweis, zum Beispiel:
  „Gespeichert in diesem Browser. Mit einem Konto hast du deine Spots auf allen
  Geräten.“ Dazu ein Link zu *Daten & Fragen*. Danach erscheint der Hinweis nie wieder.
- **Beim Anmelden** werden die Spots aus dem Browser mit den Spots im Konto
  zusammengeführt (Vereinigung, keine Duplikate). Danach wird die Liste im
  Browser geleert, und ab dann gilt das Konto.
- Ist ein gespeicherter Spot inzwischen nicht mehr veröffentlicht, wird er still
  übersprungen.

### 3.2 Safari löscht nach 7 Tagen

Safari löscht Browserdaten einer Seite, die sieben Tage lang nicht besucht wurde.
Ein Gast kann seine gespeicherten Spots also verlieren.

- **Jetzt:** Der Hinweis beim ersten Speichern sagt ehrlich „in diesem Browser“.
  Das reicht für den Start.
- **Später, optional:** Der Server setzt ein kleines Merk-Cookie („hat Spots
  gespeichert“). Ist das Cookie noch da, aber die Liste leer, zeigen wir einen
  neutralen Hinweis wie „Deine gespeicherten Spots sind in diesem Browser nicht
  mehr vorhanden.“ Das muss auf einem echten iPhone getestet werden, bevor wir
  uns darauf verlassen.

### 3.3 Begriffe vereinheitlichen

Es heißt überall **„Gespeicherte Spots“** und **„Spot speichern“**. Das Wort
„Favoriten“ verschwindet aus der Oberfläche (de und en). Routen und Dateinamen
können vorerst bleiben.

### 3.4 Technik

- Neuer kleiner Speicher `lib/guestSaved.ts`: `list()`, `add(id)`, `remove(id)`
  und eine Obergrenze von etwa 200 Spots.
- `FavoriteButton` schreibt für Gäste in diesen Speicher statt auf die Anmeldeseite umzuleiten.
- Beim Anmelden ruft der Client einmal einen neuen Endpunkt
  `POST /account/favorites/merge` mit der Liste auf. Dieser Endpunkt ist idempotent.
- Die Seite „Gespeicherte Spots“ liest für Gäste aus dem Browser und braucht
  dafür einen öffentlichen Endpunkt, der Namen und Bilder zu einer Liste von IDs liefert.

---

## 5. Profil

Das Profil wird die Seite für **die Person**. „Mein Setup“ wird aufgeteilt:

| Zieht ins Profil | Bleibt / wird Ausrüstung |
|---|---|
| Gewicht | Alle Ausrüstungsteile |
| Level je Sportart | |
| Stil und Vorlieben (z. B. Freeride, Wave) | |
| Reiseart | |
| Besuchte Spots (sind heute schon dort) | |

Die Daten selbst (`rider_profiles`, `rider_sport_profiles`) bleiben, wie sie
sind. Nur die Oberfläche zieht um.

---

## 6. Ausrüstung

### 6.1 Was sie ist

Eine Übersicht: **„Was habe ich?“**. Sie ist nur mit Konto sichtbar. Die
personalisierte Bewertung bleibt unsichtbar (Produktentscheidung E1, siehe
`docs/architecture/personalized-scoring.md`). Ein Ausrüstungshinweis pro Spot
(„Bei 22 kn: dein 9er“) kommt **später** und ist eine eigene Entscheidung. Auch
dann gilt: informieren, nicht vorschreiben.

### 6.2 Erst das Teil, dann die Sportarten

Heute gehört jedes Teil zu genau einer Sportart. Das passt nicht zur
Wirklichkeit: Ein Foil, ein Neoprenanzug oder ein Trapez dient oft mehreren
Sportarten. Neu ist daher die Reihenfolge **Teil zuerst**, die Sportarten sind
eine Eigenschaft des Teils.

### 6.3 Ablauf „Ausrüstung hinzufügen“

1. **Art:** große Kacheln mit eigenen, neutralen Symbolen:
   Kite · Wing · Segel · Twintip/Board · Foil · Surfboard · Windsurfboard ·
   Mast · Gabel · Finne · Bar · **Kleidung & Schutz** · Sonstiges.
   Die Kachel „Kleidung & Schutz“ führt zu einer zweiten Auswahl der
   **Unterart**: Trapez · Neopren · Helm · Weste · Schuhe · Sonstiges.
2. **Größe:** passend zur Art bzw. Unterart, also m² für Kite, Wing und Segel,
   Länge oder Liter für Boards, cm für Mast und Gabel, mm und Konfektionsgröße
   für Neopren, S–XL für Trapez, Helm und Weste. Optional, aber vorgeschlagen.
3. **Marke und Modell (optional):** Suche im Katalog. Wird nichts gefunden,
   ist Freitext möglich. Die Eingabe lässt sich überspringen.
4. **Sportarten:** Sie werden aus der Art vorausgewählt (Kite → Kitesurfen,
   Foil → Kite, Wing und Windsurf) und lassen sich ändern.

Danach ist das Teil in der Liste. Bearbeiten, Deaktivieren („verkauft / kaputt“)
und Löschen gibt es pro Teil.

### 6.4 Die Seite

- Gruppiert nach Art, nicht nach Sportart.
- Ein Filter oben nach Sportart, als Chips: Alle · Kite · Wing · Windsurf · Surf.
- Leer-Zustand: ein Satz und der Button „Ausrüstung hinzufügen“.

### 6.5 Bilder

Produktbilder von Herstellern nur mit **schriftlicher Erlaubnis**. Bis dahin
zeigen wir eigene, neutrale Symbole je Art. Es gibt keine Bilder aus Shops oder
Suchmaschinen.

### 6.6 Datenmodell

- Neue Tabelle `gear_item_sports (gear_item_id, sport)` oder eine Spalte
  `sports text[]`. Die Migration überträgt die heutige Einzelsportart.
- Die Sportart-Schlüssel werden vereinheitlicht. `gear_items` nutzt heute
  `wing`/`surf`, der Katalog `wingfoil`/`surfing`. Ziel ist **ein** Satz von
  Schlüsseln mit einer Migration, dazu eine Übersetzung in der API, solange
  alte Clients unterwegs sind.
- `kind` bekommt die Arten aus 6.3 (u. a. `wing`, `sail`, `mast`, `boom`,
  `fin`, `apparel`, `other`). Für „Kleidung & Schutz“ kommt eine Spalte
  `subkind` dazu (`harness`, `wetsuit`, `helmet`, `vest`, `shoes`, `other`).
  Die Liste ist am 13.12.2026 abgestimmt.
- Freitext für Marke und Modell: neue Spalten `brand_text` und `model_text`,
  wenn kein Katalogeintrag passt.

---

## 7. Entscheidungen zu den offenen Fragen (13.12.2026)

| # | Frage | Entscheidung |
|---|---|---|
| 1 | Wie groß bleibt die Kachel „Spot vorschlagen“? | Etwa halb so hoch wie heute (2.3) |
| 2 | Spot vorschlagen als Gast? | Ohne Konto absenden, E-Mail optional, unsichtbarer Spamschutz (2.4) |
| 3 | Merk-Cookie gegen das Safari-Löschen? | Erst nach einem Test auf einem echten iPhone |
| 4 | Endgültige Liste der Ausrüstungsarten | Volle Liste; Trapez, Neopren, Helm, Weste usw. als Unterarten von „Kleidung & Schutz“ (6.3) |
| 5 | Wann kommt der Ausrüstungshinweis pro Spot? | Nicht in diesem Paket |
| 6 | Desktop-Menü | Erst angleichen, wenn das Handy-Menü steht |

---

## 8. Reihenfolge der Umsetzung

Jeder Schritt ist für sich nutzbar und kann einzeln live gehen.

1. **Klickbare Handy-Vorschau** (Artifact) von Menü, Gespeicherte Spots als Gast,
   Ausrüstung hinzufügen und Profil. Gebaut wird erst nach der Freigabe.
2. **Menü:** neue Zeilen je Zustand, Impressum und
   Datenschutz in die kleinen Links, die Kachel angepasst, „Favoriten“ umbenannt,
   „Spot vorschlagen“ ohne Konto (Endpunkt öffentlich, Honeypot, Rate-Limit).
3. **Gespeicherte Spots als Gast**, mit Zusammenführung beim Anmelden.
4. **Profil und Ausrüstung trennen:** Gewicht, Level und Vorlieben ziehen ins
   Profil; „Mein Setup“ wird zu „Ausrüstung“, vorerst noch mit den alten Daten.
5. **Ausrüstung neu:** Migration (mehrere Sportarten, einheitliche Schlüssel,
   neue Arten, Freitext), dann der neue Ablauf „Ausrüstung hinzufügen“ und die
   gruppierte Liste.

Für jeden Schritt gilt: alle Texte in i18n (de und en), die Regeln aus
`DESIGN.md`, Unit-Tests für die Speicher und die Zusammenführung, und ein
E2E-Test für den Weg „Gast speichert → meldet sich an → alles ist da“.
