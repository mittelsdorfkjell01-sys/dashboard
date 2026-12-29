---
name: Surfwinddata
description: Bildgetriebener Spot-Explorer mit ruhiger Travel-Editorial-Anmutung und praezisen Wetterdaten.
colors:
  page-light: "#F8F6F2"
  band-light: "#EFEAE2"
  surface-light: "#FFFFFF"
  ink-light: "#241C17"
  ink-soft-light: "#3D332C"
  muted-light: "#6B625B"
  line-light: "#E6E1DA"
  line-soft-light: "#F0EDE7"
  page-dark: "#0E1114"
  band-dark: "#14181C"
  surface-dark: "#1A1F24"
  ink-dark: "#F1EDE7"
  ink-soft-dark: "#C7BFB6"
  muted-dark: "#9B928A"
  line-dark: "#2A2F34"
  line-soft-dark: "#22262A"
  ocean-action: "#2F475A"
  ocean-action-hover: "#263A4A"
  ocean-action-dark: "#566F84"
  ocean-text-dark: "#A2B4C4"
  ocean-text-dark-hover: "#B8C7D4"
  coastal-attention-light: "#B45309"
  coastal-attention-dark: "#E7883A"
  wind-data-light: "#3F7350"
  wind-data-dark: "#6BA97A"
  on-photo: "rgb(255 255 255 / 0.92)"
  on-photo-muted: "rgb(255 255 255 / 0.66)"
  danger-light: "#B91C1C"
  danger-dark: "#F87171"
  success-light: "#15803D"
  success-dark: "#4ADE80"
  warning-light: "#92400E"
  warning-dark: "#FBBF24"
typography:
  hero:
    fontFamily: "Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(2.5rem, 6vw, 5rem)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: "-0.02em"
  display:
    fontFamily: "Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "3rem"
    fontWeight: 500
    lineHeight: 1.05
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "clamp(1.75rem, 3vw, 2.125rem)"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1.4375rem"
    fontWeight: 500
    lineHeight: 1.25
    letterSpacing: "-0.005em"
  body:
    fontFamily: "Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  ui:
    fontFamily: "Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.5
  caption:
    fontFamily: "Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.45
  figures:
    fontFamily: "SW Figures, Poppins, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.4
  wordmark:
    fontFamily: "MADE Mountain, Poppins, system-ui, sans-serif"
    fontWeight: 400
    lineHeight: 1
rounded:
  none: "0"
  card: "20px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"
  3xl: "64px"
  4xl: "80px"
components:
  text-action:
    textColor: "{colors.ink-light}"
    typography: "{typography.ui}"
    rounded: "{rounded.none}"
    padding: "8px 0"
    height: "44px"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.ink-light}"
    typography: "{typography.ui}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
    height: "44px"
  button-primary-exception:
    backgroundColor: "{colors.ink-light}"
    textColor: "{colors.surface-light}"
    typography: "{typography.ui}"
    rounded: "{rounded.full}"
    padding: "8px 16px"
    height: "44px"
  card-spot:
    backgroundColor: "transparent"
    textColor: "{colors.ink-light}"
    rounded: "{rounded.card}"
  input-default:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.ink-light}"
    typography: "{typography.ui}"
    rounded: "{rounded.card}"
    padding: "10px 12px"
    height: "44px"
  chip-unselected:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.ink-light}"
    typography: "{typography.ui}"
    rounded: "{rounded.full}"
    padding: "8px 14px"
  chip-selected:
    backgroundColor: "{colors.ocean-action}"
    textColor: "{colors.surface-light}"
    typography: "{typography.ui}"
    rounded: "{rounded.full}"
    padding: "8px 14px"
---

# Design System: Surfwinddata

## Vor jeder neuen Komponente

Diese zehn Punkte sind die Kurzfassung des ganzen Dokuments. Sie sind
Entscheidungen, die das System bereits getroffen hat — sie noch einmal zu
treffen, nur anders, ist der Weg, auf dem eine Seite zum Flickenteppich wird.
Alles darunter erklaert, warum.

1. **Gibt es das schon?** Erst `frontend/src/components` durchsuchen. Eine
   zweite Schreibweise eines vorhandenen Musters ist die haeufigste Ursache
   fuer Abdriften.
2. **Flaeche:** standardmaessig keine. Eine Kachel hebt sich um genau eine
   Tonstufe (`bg-tile`). Einen Rahmen bekommen nur Dinge mit echter Kante —
   Eingaben, Dialoge, Overlays, Medien.
3. **Kontur:** standardmaessig keine. Eine Hairline nur dort, wo zwei Dinge
   sonst ineinanderlaufen, nie als Dekoration um eine Gruppe.
4. **Schatten:** standardmaessig keiner. `shadow-card` / `shadow-float` nur
   fuer Dinge, die wirklich ueber dem Inhalt schweben.
5. **Radius:** `rounded-card` (20px) fuer jedes Rechteck; Buttons, Chips und
   Segmented sind Pillen (`rounded-full`). Sonst `rounded-full` nur
   bei wirklich runder Silhouette.
6. **Typo:** ausschliesslich die Skala (`micro` … `hero`, `data-*`). Kein
   `text-[14px]`, kein `text-sm`, keine `sz-*` im oeffentlichen Code.
7. **Farbe:** ausschliesslich semantische Tokens. Keine Tailwind-Palette
   (`bg-gray-100`), kein Hex am Call-Site.
8. **Abstand:** Tailwind-Spacing, nichts Beliebiges. Der vertikale Rhythmus
   kommt vom Band, nicht vom Margin der Komponente.
9. **Dark Mode:** jedes Token kippt mit. Eine handgeschriebene Farbe ist eine
   Light-Mode-only-Komponente.
10. **320px und Touch:** kein horizontaler Ueberlauf bei 320px, jedes
    Bedienelement mindestens 44px hoch.

Diese Liste und die Named Rules bilden gemeinsam die Gestaltungsgrundlage.

## Wenn eine Entscheidung einer Regel widerspricht

Der Nutzer entscheidet — aber das Dokument darf nicht liegen bleiben. Kehrt
eine Entscheidung eine Named Rule um, dann wird die Regel **im selben Commit**
mitgeaendert, und sie vermerkt, was vorher galt. Eine Regel, der der Code
widerspricht, ist schlimmer als keine Regel: sie bringt allen bei, das Dokument
zu ignorieren.


## Overview

**Creative North Star: „Editorial Coast Explorer“**

Surfwinddata ist ein bildgetriebenes Entdeckungswerkzeug fuer Wassersportlerinnen und Wassersportler zwischen 20 und 40. Die Oberflaeche verbindet die entspannte, vertrauensvolle Stoeberqualitaet einer modernen Reiseplattform mit der Praezision eines Wetter-Dashboards. Sie soll nicht nur eine Frage beantworten, sondern Lust machen, laenger zu bleiben, Regionen zu vergleichen und neue Spots zu entdecken.

Die Landingpage ist grosszuegig, visuell und leicht zugaenglich. Spot-Info-Seiten lesen sich wie ein reduziertes Travel-Editorial, in dem Fotografie, Ort und praktische Hinweise zusammengehoeren. Erst im Datenbereich wechselt das Produkt kontrolliert in einen dichteren Instrumentenmodus. Diese drei Modi teilen dieselben Farben, Typografie, Radien und Interaktionsprinzipien; sie unterscheiden sich nur in Informationsdichte und Bildanteil.

**Key Characteristics:**

- Bild zuerst, Interface danach: starke, echte Spot-Fotografie traegt Orientierung und Atmosphaere.
- Ruhige, milde Neutraltoene in Light und Dark Mode; Akzentfarben bleiben selten und funktional.
- Kleine UI-Schrift trifft auf deutlich groessere Ueberschriften und grosszuegige Leerräume.
- Textlinks, Unterstreichungen und feine Konturen sind die bevorzugten Aktionen.
- Dashboard-Dichte ist auf Wetter-, Wind- und Wellendaten begrenzt.
- Dezente Icons unterstuetzen Hinweise; sie ersetzen weder Text noch eindeutige Labels.

**The Three-Modes Rule.** Discovery ist bildreich und leicht, Editorial ist erzaehlerisch und grosszuegig, Data ist kompakt und praezise. Eine einzelne Ansicht mischt nie alle drei Dichten gleichzeitig.

## Colors

Die Palette basiert auf warmen Off-Whites und braun getoenten Inks im Light Mode sowie milden, nicht tiefschwarzen Anthrazittoenen im Dark Mode. Beide Modi wirken ruhig, hochwertig und fotografiefreundlich.

### Primary

- **Deep Ocean Action** (`ocean-action`): einzige Flaechenfarbe fuer ausgewaehlte Filter, kleine primaere Kontrollpunkte und eingeschaltete Schalter. Seit 2026-11-25 die Palette „Nordsee-Schiefer“: ein kuehles Schieferblau (`#2F475A` hell, `#566F84` als Flaeche im Dark Mode), weil das vorherige Petrol mit dem hellen Himmelblau im Dark Mode (`#6FA8C0`) zu hell und verspielt wirkte. Als duenne Schrift im Dark Mode wird `ocean-text-dark` (`#A2B4C4`) verwendet; die Wellenfarbe im Daten-Tab ist `#4A6378` / `#5C7488`.
- **Warm Editorial Ink** (`ink-light` / `ink-dark`): Ueberschriften, primaerer Text und die seltene, hochpriorisierte Aktionsflaeche.

### Secondary

- **Coastal Attention** (`coastal-attention-light` / `coastal-attention-dark`): sparsame Aufmerksamkeit fuer Wortmarke, Kartenmarker, Live-Puls und Saison-Hervorhebung. Nie als Button-, Link- oder Fliesstextfarbe.
- **Wind Data Green** (`wind-data-light` / `wind-data-dark`): Datenvisualisierung und Windskala. Es ist kein Erfolgsstatus.

### Neutral

- **Warm Page** (`page-light` / `page-dark`): Standardhintergrund der Anwendung.
- **Sand Band** (`band-light` / `band-dark`): alternierende redaktionelle Abschnitte, ruhige Hinweisflaechen und leere Zustaende.
- **Clean Surface** (`surface-light` / `surface-dark`): Eingaben, Dialoge und angehobene Arbeitsflaechen.
- **Soft Ink** (`ink-soft-light` / `ink-soft-dark`): Fliesstext mit geringerer Hierarchie.
- **Muted Copy** (`muted-light` / `muted-dark`): Metadaten, Bildnachweise, Einheiten und erklaerende Nebeninformation.
- **Hairline** (`line-light` / `line-dark`): bevorzugte Trennung fuer Karten, Eingaben und Sektionen.

### Named Rules

**The Quiet Coast Rule.** Grosse, gesaettigte Farbflaechen sind verboten. Atmosphaere entsteht durch Fotografie, warme Neutrals, Raum und Typografie.

**The One Blue Rule.** `ocean-action` ist der einzige blaue Aktionsakzent. Neue Blautoene oder dekorative Verlaeufe werden nicht eingefuehrt.

**The Semantic Status Rule.** Gefahr, Erfolg und Warnung verwenden ausschliesslich ihre semantischen Tokens. Datenfarben duerfen keinen Status vortaeuschen.

**The Explain-Elsewhere Rule.** Jede Form von Erklaerung — Legende, Methodenhinweis, Farbschluessel, Quellen- oder Einschraenkungssatz, „So liest du …“ — steht auf **Daten & Fragen** (`/fragen`), nie auf der Seite selbst. Wo es zu einem Element eine Erklaerung gibt, steht dort nur ein runder Knopf mit Ausrufezeichen (`components/ExplainLink.tsx`: Tinte auf der neutralen Scheibe `--sw-disc`, 44px Tippflaeche), der direkt zur passenden Antwort auf `/fragen#<anker>` fuehrt; die Anker stehen in `lib/infoSections.ts` und sind oeffentliche URLs. Das Ausrufezeichen ist hier nie rot: Rot bleibt allein dem Sicherheitshinweis vorbehalten. Gilt fuer jede neue und jede ueberarbeitete Oberflaeche (seit 2026-12-19; erster Fall: die Farbtiefe-Legende unter „Nach Region“ in der Suche, jetzt `#windmonate-suche`). Ausgenommen sind Achsenbeschriftungen, Einheiten und Quellenzeilen, die rechtlich oder lizenzbedingt am Inhalt stehen muessen.

**The Spot Mark Rule.** (seit 2026-12-26, Nutzerentscheidung) Auf der oeffentlichen Karte (`/map`, `public-map/spotImages.ts`) ist ein Spot ein Punkt mit **weissem Ring**, innen eine Farbe, die einen Wert traegt — nie Deko:

- **Spots und Wind:** der Kern hat die Windfarbe der Website (`lib/windScale.ts`, `WIND_BINS`: grau bei wenig Wind, blau, gruen, gelb, orange) fuer den Wind am Spot zur eingestellten Stunde, gelesen aus dem Windfeld der Karte. Solange das Feld nicht oeffentlich ist, kommt der Wert aus der Punktvorhersage des Spots (`/spots/live`, `public-map/useLiveTones.ts`; Nutzerentscheidung 2026-12-26). Ohne Wert bleibt der Kern Tinte wie vorher.
- **Wellen (nur im Modus „Wellen“):** der Kern ordnet die See am Spot grob ein, in fuenf festen Stufen von Rot ueber Gelb nach Gruen (`public-map/spotTones.ts`). Mass ist die Wellenleistung P = 0,49 · H² · T in kW/m (H = signifikante Hoehe, T = Periode, aus dem Wellenfeld, ersatzweise aus der Punktvorhersage): unter 1 rot, 1–3 orange, 3–6 gelb, 6–12 hellgruen, ab 12 gruen. Das ist **keine Entscheidung** und keine Spot-Bewertung: Spot-Eigenschaften (Ausrichtung, Grund, Gezeiten) fliessen nicht ein, nichts wird ausgegraut oder versteckt, es gibt kein „gut fuer dich“.
- **Gruppen:** weisse Scheibe mit feinem Innenring (Doppelkreis) und grosser Zahl, ohne Farbe.

Das ist die einzige Ausnahme von Produktentscheidung E1 („kein Ampelsystem“, `docs/concepts/differenzierung-8-punkte.md`); ueberall sonst gilt E1 unveraendert. Vorher (bis 2026-12-26) waren alle Punkte Tinte mit weissem Ring und die Karte zeigte keine Einordnung. Die Erklaerung der Stufen gehoert nach der Explain-Elsewhere-Regel auf Daten & Fragen.

**The Photo Contrast Rule.** Inhalte auf Bildern verwenden ausschliesslich `on-photo` und `on-photo-muted` sowie einen lokal begrenzten Scrim, wenn der Bildkontrast nicht reicht.

## Typography

**Display Font:** Poppins mit System-Fallbacks

**Body Font:** Poppins mit System-Fallbacks

**Figures Font:** SW Figures/Manrope fuer Ziffern, Poppins fuer Buchstaben

**Wordmark Font:** MADE Mountain ausschliesslich fuer „surfwind data“

**Character:** Poppins liefert eine moderne, unaufgeregte Geometrie fuer Editorial und UI. Manrope stabilisiert tabellarische Wetterwerte, ohne als zweite sichtbare Textstimme aufzutreten. MADE Mountain bleibt ein Markenzeichen und wird nie fuer Seitenueberschriften verwendet.

### Hierarchy

- **Hero:** fuer Orts- und Regionstitel auf starken Bildbuehnen; kurz, maximal zwei Zeilen.
- **Display:** fuer seltene grosse redaktionelle Aussagen, nicht fuer Standardseiten.
- **Headline:** fuer Seiten- und Sektionsueberschriften; gross genug, um die kleine UI-Typografie bewusst zu kontrastieren.
- **Title:** fuer Modul-, Karten- und Dialogtitel.
- **Body:** fuer redaktionellen Text; laengere Zeilen bleiben auf `max-w-measure` (62 Zeichen) begrenzt.
- **UI:** fuer Controls, Navigation und Hinweise. Das ist die Standardschrift der Bedienoberflaeche.
- **Caption:** fuer Metadaten, Einheiten, Bildnachweise und dichte Legenden. Nie fuer handlungsrelevante Anweisungen.
- **Figures:** fuer Wind, Boeen, Wellen, Temperaturen und tabellarische Werte; immer mit tabellarischen Ziffern.

Versale Labels verwenden ein einheitliches Tracking von `0.14em`. Fliesstext wird nicht fett gesetzt, um fehlende Struktur auszugleichen.

**The Light Figures Rule** (Vexto, 2026-12-15). Schwer gibt es nicht mehr: Medium (500) ist die staerkste Stufe fuer UI, Titel und aktive Zustaende, 600 nur noch fuer grosse Hero-Titel (`font-bold`). In Tailwind sind `font-semibold` auf 500 und `font-bold` auf 600 umgelegt, damit bestehende Klassen folgen; der Admin stellt 600/700 unter `.admin-scope` wieder her. Grosse Werte stehen in Light (300). Zahlen sind hell (`ink`), der Text drumherum einen Ton dunkler: Der Seitengrund setzt Fliesstext auf `ink-soft`, Ueberschriften, `strong` und Ziffern (`tabular-nums`, `font-figures`) bleiben `ink`; Einheiten neben einer Zahl in `muted`. Die Mikrostufe ist 11px (vorher 10px). Vorher: 500 und 600 trugen die Hierarchie, 700 fuer Hero-Titel, Fliesstext in `ink`.

**The One Editorial Voice Rule.** Ausser Wortmarke und Datenziffern spricht die gesamte Anwendung mit Poppins.

**The Small UI, Large Place Rule.** Bedienelemente bleiben kompakt; Namen von Orten, Seiten und redaktionellen Kapiteln erhalten sichtbar mehr Massstab.

## Layout

Das Layout folgt einem gemeinsamen Aussenrahmen von `1570px`. Kopfzeile, Hero, Inhaltsbaender, Spot-Grids und Footer richten sich an denselben Kanten aus. Mobile Seiten verwenden in der Regel `16px` horizontalen Innenabstand, groessere Viewports `32px` bis `40px`. Einspaltige Such- und Inhaltsbereiche sind auf `760px`, laufender Text auf `62ch` begrenzt.

Die Landingpage beginnt mit einer nahezu viewport-hohen Bildbuehne und einer zentralen Suche. Darunter folgen luftige, bilddominierte Spot- und Regionsraster: zwei Spalten auf kleinen, drei auf mittleren und bis zu fuenf auf grossen Viewports. Karten zeigen zuerst das Bild; Name, Ort und wenige Live-Werte folgen kompakt darunter.

Spot-Info-Seiten kombinieren einen vollbreiten Editorial Hero mit versetzten Inhaltsbaendern. Auf Desktop entsteht eine asymmetrische Dreispalten-Komposition aus Einordnung, Galerie und Fakten; mobil wird sie zu einem nachvollziehbaren Einzelstrom. Datenansichten duerfen dichter werden, behalten aber dieselben Kanten, Typorollen und Interaktionsgroessen.

Stand 2026-12-28: Beide Karten (/map und Spot-Info) kennen nur noch die Kartenarten Satellit (Standard) und Karte (intern `seafloor`: Meeresboden im Meer, Relief an Land; bis 2026-12-28 „Meeresboden“ genannt, `lib/mapLook.ts`); Gelände, Karte und die dunkle Karte sind entfernt, der Kartengrund folgt keinem Theme mehr. Im Ebenen-Feld stehen die beiden Kartenarten als Kacheln im Verhaeltnis 4:2 (4 breit, 2 hoch; seit 2026-12-28, vorher 4:3). Die folgenden Absaetze beschreiben fruehere Staende.

Die oeffentliche Vollbildkarte hat im Dark Mode seit 2026-11-28 einen Mittelton-Grund („Schiefer und Sand“, `public-map/mapStyle.ts`): sandgraues Land mit leichtem Geländeschatten, ein Meer mit echter Tiefe von hellem Flachwasser bis Schieferblau (Mapzen-Hoehenkacheln). Im Light Mode gilt seit 2026-12-07 „Papier“ (`PAPER_GROUND`): fast weisses, warmes Land, weisse Strassen, helles Meer mit hellerer Tiefenstufe, weil der Mittelton auf der weissen Seite als dunkler Block stand. Wo Meer ist, entscheiden seit 2026-12-03 allein die OpenStreetMap-Wasserflaechen; die Tiefe ist nur noch eine Toenung der Uebersicht: sie blendet erst ab 20 m Tiefe ein und zwischen Zoom 7 und 10 aus (beide Karten). Vorher faerbte sie alles unter 0,5 m Hoehe blau – eingedeichtes Tiefland (Probstei, Wattkueste, Niederlande) erschien als Meer, und das grobe Tiefenraster zeichnete eckige falsche Kuesten. Nur Panels und Glyphen folgen dem Theme; Spotpunkte, Sammelmarken und Namen gehoeren zur Karte und bleiben gleich. Im Ebenen-Menue (jetzt in allen Modi) waehlt man Karte oder Luftbild (Esri, aufgehellt wie auf Spot-Info) und kann beide als Globus zeigen; Wind- und Wellenfarbe legen sich dann auf die Kugel. Vom 2026-11-20 bis 2026-11-27 folgte die Karte dem Theme (im Dark Mode ein dunkler, blaugrauer Grund, `GROUND.dark`); auf ausdruecklichen Wunsch abgeloest, weil die Karte weder zu hell noch zu dunkel sein soll. Bis 2026-11-20 blieb sie als helle Kartenarbeitsflaeche theme-unabhaengig; ein dunkler Grund war am 2026-10-11 einen Tag lang versucht und als „Russ" verworfen worden. Der Wechsel kam auf ausdruecklichen Wunsch. Die Lage-Karte auf Spot-Info folgte dem Theme vom 2026-11-22 bis 2026-11-27 ebenfalls und hat seit 2026-11-28 denselben festen Mittelton (siehe Standard Map Rule). Kartenfarben werden nicht als allgemeine Produkttokens wiederverwendet.

**The One Map Surface Rule.** Alle Modi der oeffentlichen Karte (Spots, Wind, Wellen) teilen ein Overlay-Vokabular. Der Grund bleibt seit 2026-11-28 in beiden Themes gleich (siehe oben; vorher folgte er dem Theme); alles, was darauf liegt, ist das Haussystem: im Light Mode setzt `.sw-theme-light` (index.css) den vollstaendigen hellen Tokensatz auf die Kartenwurzel, im Dark Mode gelten die dunklen Haustokens, Panels verwenden `surface`, `line` und die beiden Hausschatten, Typografie kommt aus der Typo-Skala. Kartenlokal sind ausschliesslich die `--map-*`-Tokens fuer Markenfarbe, Linie und Glyphen-Halo. Ein Panel darf keine zweite Palette mitbringen: Das Vorhersage-Sheet der Windkarte lief bis 2026-11-16 in der dunklen Daten-Palette (`daten-dark`) und machte den Moduswechsel zu einem Systemwechsel mitten auf einer hellen Karte. Seit 2026-11-25 folgt auch die Daten-Seite dem Theme und hat denselben Seitengrund wie Info; vorher war sie immer dunkel (`#0A0C0E`, Figma Frame 67). `.daten-theme` (daten-theme.css) bringt nur noch die Datenfarben fuer Welle, Regen, Sonne/Mond und die Temperaturmischung je Theme mit, keine eigene Palette.

**The Standard Map Rule.** Die Lage-Karte auf Spot-Info (`LocatorMap`, MapLibre) hat seit 2026-11-28 denselben Look wie /map („Schiefer und Sand“, `locator/standardStyle.ts`, OpenFreeMap-Vektorkacheln): sandgraues Land mit Geländeschatten, Meer mit echter Tiefe, gedaempfte Strassen und dunkle Namen; im Light Mode seit 2026-12-07 der Papier-Grund wie auf /map (`PAPER`). Pins, Glyphen und Spot-Punkt bleiben in beiden Themes gleich. Ebenen wie auf /map: Karte oder Luftbild, beide auch als Globus (vorher Karte/Gelaende/Luftbild/Globus, 2026-11-27). Bis 2026-11-27 folgte sie Apple Maps' Standardkarte: warmes helles Land, weiches Blau fuer Wasser, blasses Gruen, weisse Strassen, gelbe Autobahnen, graue Namen mit weissem Halo. Bis 2026-11-17 war sie fuer einen Tag eine Satellitenkarte und wurde auf ausdruecklichen Wunsch zur Standardkarte. Bedienelemente sind blosse weisse Glyphen mit dunklem Halo (Kreuz, Plus, Minus, Standort, Route), keine Flaechen. Ortssymbole sind 22-px-Scheiben wie bei Apple (Parken als abgerundetes Quadrat), der Name darunter in der Kategoriefarbe; sie werden nach Zoom gestaffelt und nie gestapelt (`locator/poiLayout.ts`). Die Ortskarte zeigt nur, was in OpenStreetMap eingetragen ist, ohne Hinweis- oder Leer-Saetze. Bewertungen gibt es bewusst nicht; Routen werden an Apple bzw. Google Maps uebergeben. Seit 2026-11-28 zeigen Spot- und Standort-Kachel darueber drei Zeilen Auto, Fahrrad, Zu Fuss mit Fahrzeit (ohne Verkehr) und Strassenstrecke von openrouteservice (kostenloser Plan, ueber unser Backend, Start auf ~100 m gerundet, 30 Tage zwischengespeichert, Tagesbudget unter dem Freikontingent); jede Zeile uebergibt im jeweiligen Modus (Fahrrad immer an Google Maps, weil Apples URL-Schema kein Fahrrad kennt). Ohne Schluessel, ohne Standort oder bei verbrauchtem Kontingent bleiben die Zeilen als reine Uebergabe ohne Zahlen. Fahrrad erst unter 120 km, zu Fuss unter 25 km Luftlinie. Die Kacheln, die ein Tipp auf Ort, Spot oder Standort oeffnet, sind seit 2026-11-21 minimal (Variante B): Ortssymbol vor dem Namen, eine leise Zeile (Kategorie und Entfernung zum Spot, bei Parken/Camping die eingetragene Gebuehr), Oeffnungszeiten nur wenn eingetragen, dann eine Outline-Aktion ueber die volle Breite „In Apple Karten/Google Maps öffnen“, die den Ort selbst oeffnet. Vorher zeigten sie einen Faktenblock (Adresse, Angebot, WLAN, Hunde …), Website/Anrufen/Instagram und eine gefuellte „Route“-Flaeche. Fotos, Bewertungen und aktuelle Zeiten liefert die Karten-App; eigene Ortsfotos gibt es bewusst nicht (OpenStreetMap hat praktisch keine, Google Places waere kostenpflichtig und auf fremder Karte rechtlich ungeklaert). Die Wahl der App folgt dem Browser, nicht dem Geraet: nur Safari bekommt Apple Karten, alle anderen (auch Chrome auf dem iPhone) Google Maps (`lib/mapLinks.ts`, vorher jedes Apple-Geraet). Seit 2026-11-22 folgt die ganze Lage-Karte dem Seitenthema (vorher war sie in beiden Themen hell und stach auf der dunklen Spot-Info-Seite heraus; am 2026-11-21 folgten fuer einen Tag nur die Kacheln): im Dark Mode dieselbe Karte gedaempft (`standardStyle("dark")`: dunkles, entsaettigtes Land knapp ueber der Seitenflaeche, blaugraues Meer, gedimmte Strassen, helle Namen), helle Glyphen und hellere Kategorienamen. Das Land bleibt heller als die Kachel (`surface`), damit die Kachel mit Linie und Schatten abhebt. Der Spot ist seit 2026-11-22 derselbe kleine Punkt wie auf /map (`.swd-pm-dot`): 12 px in der Tinte des Themas mit Ring in ihrem Gegenteil, also im Dark Mode ein heller Punkt mit dunklem Ring, redaktionell 16 px mit Hausmarke, Community offen (`spotDotHtml` in `lib/spotPin.ts`). Vorher war er ein 32-px-oranger Punkt im Pfirsich-Halo (2026-11-18) und damit eine zweite Spot-Sprache neben /map. Weil die Kachel auf dem Handy das Quellen-„i“ verdeckt, nennt die Ortskachel „Daten © OpenStreetMap-Mitwirkende“. Seit 2026-11-22 steht rechts neben dem Namen einer Ortskachel „Geöffnet“ (success-Gruen) oder „Geschlossen“ (danger-Rot), berechnet aus dem eingetragenen `opening_hours` zur Ortszeit des Spots (`locator/openingStatus.ts`). Das ist auf ausdruecklichen Wunsch die einzige Stelle ausserhalb eines Gefahrensatzes, an der Rot erscheint; vorher behauptete die Karte bewusst nie, ob ein Ort gerade offen ist. Der Status erscheint nur, wenn er sicher ablesbar ist: ohne Zeiten, ohne Spot-Zeitzone, bei Saisons, Schulferien, „PH off“, Sonnenauf-/-untergang oder einem offenen Ende nach dessen Beginn steht nichts. Die eingetragenen Zeiten bleiben darunter sichtbar.

**The Named Field Rule.** Wenn eine Karte eine physikalische Groesse als Flaechenfarbe zeichnet, benennt sie die Skala auf der Karte — mit derselben Farbsprache, die Diagramme und Vorhersagebalken verwenden (`lib/windScale.ts`), und mit Modell und Lauf. Das Feld lief bis 2026-11-16 auf einer eigenen kontinuierlichen Rampe ohne Legende: dieselbe Windgeschwindigkeit hatte im Balken eine andere Farbe als im Feld darunter, und nichts auf der Karte sagte, was die Farben bedeuten. Die Legende ist eine Beschriftung, keine Bedienflaeche; auf schmalen Viewports tritt sie zurueck, sobald das Sheet die Werte ausschreibt.

**The Single Surface Map Rule.** Seit dem Redesign vom 2026-11-19 (`frontend/src/public-map/`) ist `/map` EINE MapLibre-Flaeche fuer Spots, Wind und Wellen; der Modus tauscht nur Ebenen, nie die Kartentechnik (vorher: Leaflet fuer Spots, MapLibre fuer Wind/Wellen). Der Grund ist ein eigener, stark zurueckgenommener heller Vektorstil (`public-map/mapStyle.ts`, OpenFreeMap) statt der Carto-Raster; Ortsnamen liegen ueber dem Feld; seit 2026-12-05 (Stufe 2) in derselben Karte – Farbflaeche, Partikel und Pfeile sind dort eigene WebGL-Ebenen zwischen Grund und Namen (vorher eigene Canvas mit einer zweiten, durchsichtigen Namenskarte darueber). Seit 2026-12-28 gibt es keine Hilfskarte mehr: die Wassermaske ist ein Pass derselben Karte (`public-map/waterMask.ts`), und beide Kartenarten liegen in einem Stil, den /map und die Spot-Info-Karte teilen (`lib/mapCore.ts`). Die drei Modi sitzen als segmentierte Pille oben in der Mitte (aktive Pille mit Wort, vorher drei lose Woerter; bis 2026-11-20 lagen sie in der unteren Insel). Rechts steht ein Glyphenstapel aus Suche, Standort und Ebenen (bis 2026-12-10 auch eine Liste „Spots im Ausschnitt“ als Glyphe; seit 2026-12-11 entfernt, auf Wunsch des Nutzers: die Karte selbst ist die Uebersicht; Ebenen bis 2026-11-27 nur in Wind/Wellen; seit 2026-11-28 in allen Modi, weil dort auch Karte/Luftbild und Globus gewaehlt werden). Im Modus Spots ist unten nichts ausser der Spot-Leiste nach einem Tipp. Ueber den Spots stehen keine Werte. Auf der Spots-Karte oeffnet ein Tipp unten eine Leiste nur mit Name, Region und „Zum Spot →" (Info-Seite). Auf Wind und Wellen liegt unten ein reiner Zeitregler (Stundenstreifen zum Vor- und Zurueckwischen, stufenlos, ohne Abspielen); mit gewaehltem Spot steht rechts darin „Zum Spot →" direkt zum Daten-Tab. Ein Forecast im Regler und eine schwebende Spot-Pille darueber folgen in einem naechsten Schritt (Stand 2026-11-20). Wind- und Wellenkarte zeigen keine Legende (Wellen bis 2026-11-21 mit Legende). Die Zeitleiste reicht in die Vergangenheit, soweit die Veroeffentlichung sie traegt: "Jetzt" steht in der Mitte unter der Nadel, links die vergangenen, rechts die kommenden Stunden; Datum klein und regular, rechts in derselben Zeile "Zum Spot" (Daten-Tab). Die Modi ersetzen den History-Eintrag statt einen neuen anzulegen – "Zurueck" verlaesst die Karte sofort. Windfarbe seit 2026-12-02 deckend genug, um als Hausfarbe gelesen zu werden (43–82 %, volle Staerke ab 25 kn; vorher 22–47 %, das mischte sich mit dem sandgrauen Land zu Grau und Graugruen); damit das Gelaende lesbar bleibt, liegt auf der Windkarte der Gelaendeschatten ein zweites Mal UEBER der Farbe (`relief-over` in `nameLayers`), zusammen mit Kuestenlinie und Namen. Wellenfarbe: ruhige See im Graublau der Windkarte bei 5 kn, Farbe erst ab gut 1 m, Deckkraft hoechstens 50 %. Das Land der Wellenkarte traegt dasselbe Graublau (Windkarte bei ~8 kn), die Kuestenlinie liegt auch hier ueber dem Feld. Wellenpfeile: eigenes, dichteres Raster (32–64 px), reichen bis an die echte Kueste (Wassermaske entscheidet, Kuestenzellen nehmen den Wert der naechsten Seezellen) und zeigen, wo veroeffentlicht, die Laufrichtung der Hauptduenung; die Farbe bleibt die Gesamtwelle. Keine Hover-Pille mehr: Ein Tipp (Finger oder Maus) auf einen beliebigen Punkt oder Spot in Wind/Wellen fuellt die Zeitleiste selbst mit dem Forecast (2026-11-21, vereinfacht statt eingebettetem Meteogramm): jede Stundenspalte traegt Windbalken mit Boee, Windwert, Windrichtung, Wellenhoehe und Duenungsrichtung – bei Wind und Wellen identisch, links ein fester Zeilenschluessel (Wind-/Wellen-Icon), die Nadel bleibt die Uhr. Kachel ~180 px statt ~330 px, damit die Karte darueber antippbar bleibt. Bewusst deckend, nicht transparent: Mikro-Zahlen ueber bewegten Partikeln waeren nicht lesbar. Spot = Spot-Vorhersage (mit Stand), freier Punkt = Feld-Zeitreihen; Wind setzt sich aus Kurzfrist- und weiterreichendem Modell zusammen (feinstes Modell gewinnt), Quelle einzeilig darunter; Koordinaten als Titel, Tipp-Marke, Schliessen-Kreuz. Schrift und Glyphen tragen auf der ganzen Public-Seite keinen Schatten, keinen Halo und keinen Drop-Shadow (2026-11-21, "komplett klar"); Kartennamen ohne Text-Halo (die Luftbild-Namen behalten ihren dunklen Rand, wie auf der Spot-Karte); seit 2026-12-02 eine feste Namens-Hierarchie: Laender bis Zoom 6 (10 → 13 px), Staedte ab 4,5 (11 → 16 px), Orte ab 7 (11 → 14 px), Doerfer ab 10 (11 → 13 px), Meere frueh, Seen und Buchten ab 6; bei Kollision gewinnt der wichtigere Name (Ebenenreihenfolge plus `rank`), und Namen blenden in 180 ms statt hart zu springen (vorher Staedte und Orte gemeinsam ab 6, ohne Rangfolge, `fadeDuration: 0` – Namen blinkten beim Zoomen); schwebende Elemente werden per margin statt translate(-50%) zentriert, damit Text nicht auf halben Pixeln liegt. Zurueck-Pfeil und Schliessen-Kreuz brauchen seit 2026-11-29 keine Ausnahme mehr: ueber Fotos sitzen sie auf einer dunklen Scheibe statt auf einem Schatten (siehe The Back Disc Rule; bis 2026-11-28 behielt der weisse Pfeil ueber Fotos seinen Drop-Shadow). Wind zeichnet die Flaeche und wahlweise Partikel ODER Pfeile (Ebenen), nie beides (vorher beides zugleich). Partikel und Pfeile sind schlicht weiss, ohne Halo und ohne Leuchten. Seit 2026-12-28 (Nutzerwahl im Artefakt „Meeresboden: Neigung, Windstriche, Farben“) startet die Windkarte OHNE Farbflaeche: die Grundkarte bleibt, wie sie ist, und die Partikel tragen die Windfarbe des Modells an ihrer Spitze (`fieldColors.windRgb`), 0,8 px breit, 52 % deckend, 1,2-mal so dicht; Laenge, Lebensdauer und Tempo unveraendert. Wer im Ebenen-Feld die Farbflaeche einschaltet, bekommt wieder weisse Partikel darueber. Partikel-Schweife sind Geometrie (jeder Partikel merkt sich seine letzten Positionen, die Flaeche wird je Frame geleert) – nicht mehr per Ueberblenden ausgeblichen, weil das einen grauen Restschleier ueber der Karte hinterliess (2026-11-21); Dichte und Deckkraft von Partikeln, Pfeilraster (~42–84 px) und Farbflaechen wurden gesenkt, damit die Grundkarte lesbar bleibt. Die Moduspille hat in allen Modi dieselbe Breite. Pfeil = Schaft + gefuellte Spitze (35 %), zeigt wohin Wind/Welle laeuft, Laenge waechst mit der Wurzel des Werts (14–24 px), Flaute unter 2 kn ist ein offener Kreis, fehlende Daten zeichnen nichts. Das Pfeilraster haengt an der Welt und ist zweistufig: die groben Punkte bleiben beim Zoomen stehen, die Zwischenpunkte blenden mit dem Zoom stufenlos ein und aus – kein Neu-Verteilen. Wellen sind eine Farbflaeche, deren Deckkraft mit der Hoehe waechst, plus Pfeile in Laufrichtung; die Farbe endet exakt an der Vektor-Kuestenlinie (Wassermaske), nicht an den groben Modellzellen, und das Land behaelt dieselben Farben wie auf der Windkarte. Auf der Windkarte liegt eine feine Kuestenlinie ueber der Farbe, damit das Land lesbar bleibt; die durchgehenden Kammlinien vom 2026-11-19 sind wieder entfernt. Die Kartenflaeche malt Wind und Wellen als FLIESSENDEN Verlauf (`public-map/fieldColors.ts`), dessen Stuetzpunkte die Haus-Windstufen in der Mitte jeder Stufe sind; das weicht fuer die Karte bewusst von der Named Field Rule (diskrete Stufen, 2026-11-16) ab, auf ausdruecklichen Wunsch nach einem Referenzbild. Balken und Diagramme ausserhalb der Karte behalten die Stufen. Bewertet wird weiterhin nichts.

**The Map Entry Rule.** Seit 2026-12-02 oeffnen Startseite und Ergebnisseite die Karte auf Spots MIT Modusschalter (Spots, Wind, Wellen in einer Karte, auf ausdruecklichen Wunsch); vom 2026-11-28 bis 2026-12-01 oeffneten sie nur Spots (`?only=spots`, ohne Schalter) — der Parameter wird fuer damals geteilte Links weiter beachtet, aber nicht mehr erzeugt. Die Daten-Seite eines Spots oeffnet nur Wind und Wellen (`windMapHref(..., { toggle: false })`). Die Ergebnisseite dockt am Desktop dieselbe Karte eingebettet an (`<PublicMap embedded>`: startet auf Spots, mit Modusschalter, kein Zurueck, keine Suche, schreibt nie die URL), vorher die alte Windkarte (`WindExplorer`, auf Wind festgelegt). Seit 2026-12-06 ist die Ergebniskarte reduziert (`embedded.minimal`): nur Spots, ohne Modusschalter, ohne Listen- und Ebenen-Glyphe, ohne Spot-Leiste unten — ein auf der Karte gewaehlter Spot erscheint stattdessen als erste Kachel der Ergebnisspalte („Auf der Karte gewählt“); die Karte schliesst oben buendig mit der ersten Ergebniszeile ab und steht beim Scrollen still (Sticky-Abstand gemessen statt `top-24`). Regionskacheln haben ueberall die Groesse der Spot-Kacheln (Ergebnisse 4, Regionsseite 5 je Zeile). Seit 2026-12-02 bettet auch die Startseite dieselbe Karte ein (Abschnitt „Karte“ vor „Alle Spots entdecken“, alle Spots gerahmt); sie wird erst geladen, wenn ihr Rahmen in die Naehe des Viewports kommt. Seit 2026-12-11 zeigt JEDE eingebettete Karte nur Spots, ohne Modusschalter (`embedded` impliziert `spotsOnly`); vorher trugen Startseite und Ergebnisseite (vor `minimal`) den Schalter. Wind und Wellen gibt es nur auf der Vollbildkarte, die der Kartenknopf unten in der Mitte oeffnet; dort bleibt der Schalter. Eingebettete Karten tragen Plus/Minus im Glyphenstapel (die Vollbildkarte nur bei Zeigergeraeten, auf Touch zoomt man mit zwei Fingern), weil eingebettet sonst nur Strg/⌘ + Mausrad zoomte. Die Regionsseite bettet dieselbe Karte ein, auf die Spots der Region gerahmt (vorher Leaflet mit Carto-Kacheln); eingebettet im Seitenfluss zoomt die Karte nur mit Strg/⌘ + Mausrad bzw. zwei Fingern, damit die Seite weiter scrollt. „Spot vorschlagen“ nutzt denselben Grund mit der Tippunkt-Nadel (vorher Leaflet, oranger Kreis). Damit gibt es im oeffentlichen Teil kein Leaflet mehr; `WindExplorer`, `pages/MapView.tsx` und die alte Feld-Technik sind geloescht (2026-11-28). Ein Tipp auf einen Spot fliegt auf jeder Karte heran (`flyTo`, 1,4 s; /map mindestens Zoom 12, Spot-Info mindestens 15), statt nur seitlich zu schwenken; bei reduzierter Bewegung springt die Karte.

**The One Pin Rule.** Seit 2026-11-28 („J · Ruhiger Punkt, lauter Tippunkt“) zeichnet jede oeffentliche Karte dieselben Pins (`lib/mapMarks.ts`, Stile in `index.css`): ein Spot ist ein ruhiger 14-px-Punkt (dunkel mit weissem Ring; redaktionell 16 px mit Hausmarke, Community offen); der ausgewaehlte Spot wird eine 26-px-Scheibe in Schieferblau mit dem weissen Zeichen seiner ersten Sportart; die angetippte Stelle ohne Spot ist der einzige laute Pin, ein schieferblauer Tropfen, der kurz herabfaellt (bei reduzierter Bewegung steht er). Auf Spot-Info ist der Spot der Seite immer der ausgewaehlte Spot. Pins haben feste Farben, weil die Karten in beiden Themes gleich bleiben. Auf der oeffentlichen Karte (`public-map/`) zeichnet seit 2026-12-03 MapLibre die Spots selbst (`spotLayers.ts`, Bilder aus `spotImages.ts`, die die bisherigen CSS-Pins pixelgleich nachbilden, Namen in Poppins, Gruppenzahlen in Manrope); vorher waren es DOM-Knoepfe, die React bei jedem Kamera-Frame neu setzte. Tastatur und Screenreader erreichen die Spots ueber eine Liste („Spots auf der Karte“), die erst beim Fokus als kleines Panel erscheint; der Name unter dem gewaehlten Spot steht 5 px tiefer als unter einem Punkt, damit er den Ring der Scheibe nicht beruehrt. Seit 2026-12-11 (`clusterFocus.ts`, `clusterBloom.ts`): Ein Tipp auf eine Gruppe zoomt mindestens so nah wie ein Tipp auf einen einzelnen Spot und mindestens, bis sich ihre Spots trennen, aber nie weiter, als die ganze Gruppe ins Bild passt; dabei blueht die Gruppe auf (die Punkte wandern aus der Gruppenmarke an ihren Platz, bei reduzierter Bewegung ohne Animation). Ein Tipp auf einen Spot faehrt auf derselben Kurve heran. Spotnamen stehen unter dem Punkt, nie ueber einer anderen Marke, erscheinen beim manuellen Zoomen ab Zoom 8 und blenden erst nach der Kamerafahrt ein; vorher zoomte ein Gruppentipp ohne Aufbluehen, und Namen konnten Punkte ueberdecken. Die Spot-Leiste unten ist in der Karte zentriert, nicht im Viewport. Vorher: Kreise ueberall, ausgewaehlt nur vergroessert mit orangem Ring, Tippunkt als Ring mit Punkt, auf der Regionsseite eine Tropfennadel und beim Spot-Vorschlag ein oranger Kreis.

Touch-Ziele sind mindestens `44px` hoch oder breit. Bewegliche Browserleisten und Safe Areas werden auf mobilen Vollbildansichten beruecksichtigt. Horizontales Scrollen ist nur in klar erkennbaren Rails, Tabellen und Diagrammen erlaubt.

**The Shared Edge Rule.** Oeffentliche Seiten erfinden keine eigenen Containerbreiten; sie verwenden `page`, `content`, `measure` oder — nur fuer eine Seite mit eigener Navigationsspalte — `measure-wide` und `measure-nav`. (Die Regel nannte frueher nur `page`, `content` und `measure`; `measure-wide` stand bereits als undokumentierte vierte Breite im Code. `measure-nav` ist `measure-wide` plus Navigationsspalte und Spaltenabstand: Eine Seite mit Seitennavigation zentriert dieses Paar, sonst sitzt der Text sichtbar rechts der Fensterachse, weil nur der Rest neben der Navigation zentriert wird.)

**The Image Breathing Rule.** Bildraster erhalten mehr vertikalen als horizontalen Abstand, damit das Stoebern ruhig und nicht katalogartig dicht wirkt.

## Elevation & Depth

Surfwinddata ist flach als Standard. Tiefe entsteht zuerst durch Tonwechsel, Fotografie, Ueberlagerung und feine Hairlines. Schatten markieren nur Elemente, die sich tatsaechlich ueber den Inhalt legen oder als schwebende Arbeitsflaeche verstanden werden muessen.

### Shadow Vocabulary

- **Card:** `0 12px 34px -18px rgba(36, 28, 23, 0.20)` fuer wenige leicht angehobene Eingaben, Auth-Dialoge und Kommentarboxen.
- **Float:** `0 24px 32px -16px rgba(36, 28, 23, 0.24), 0 48px 80px -24px rgba(36, 28, 23, 0.30)` fuer Modals, offene Suche und wirklich schwebende mobile Controls.

Beide Werte stehen einmal in `index.css` als `--sw-shadow-card` und `--sw-shadow-float`; `tailwind.config.js` liest sie von dort, handgeschriebenes CSS ebenfalls. Eigene `box-shadow`-Werte in Komponenten- oder Karten-CSS sind damit kein Spielraum mehr, sondern eine Abweichung. Ausgenommen ist der Glyphen-Halo der Karte (`--map-glyph-halo`, `--map-mark-halo`): Er ist keine Hoehe, sondern Lesbarkeit einer dunklen Marke auf einem hellen Raster.

**The Flat-by-Default Rule.** Eine normale Karte, ein Inhaltsband oder eine statische Infotafel erhaelt keinen Schatten. Eine Hairline oder ein Tonwechsel reicht.

**The Functional Lift Rule.** Schatten erklaeren Ebenen und Interaktion; sie sind kein dekorativer Glanzeffekt.

## Shapes

Ein sanft gerundetes Rechteck mit `card`-Radius (20px, seit 2026-12-15 nach dem Vexto-Inventar; vorher 14px) ist die gemeinsame Form fuer Medien, Karten, Eingaben, Dialoge und Tafeln. Die konstante Rundung erzeugt Ruhe und verhindert eine beliebige Mischung aus kleinen und grossen Ecken. Alles, was man drueckt oder waehlt, ist eine Pille oder ein Kreis: Buttons, Chips, Segmented (Ruecken und Schieber) sowie echte Kreise, Statuspunkte, Avatare und Slider-Griffe. Linien-Icons zeichnen mit 1,5 px Strich und runden Enden (vorher 1,8 px).

Konturen sind fein und neutral. Dicke Rahmen, doppelte Einfassungen und dekorative Kartenrahmen werden vermieden. Bilder werden sauber auf den gemeinsamen Radius beschnitten; vollbreite Hero-Bilder duerfen kantenlos sein.

**The One Corner Rule.** Neue rechteckige Komponenten verwenden `card`; `full` wird nur eingesetzt, wenn die Silhouette semantisch rund oder pillenfoermig ist.

## Components

### Actions and Buttons

- **Default:** Textaktion mit mindestens `44px` Touch-Hoehe; Hover wird durch Unterstreichung und leichte Opazitaetsaenderung sichtbar.
- **Inline Link:** dauerhaft unterstrichen, wenn er innerhalb von Fliesstext oder Hinweisen steht.
- **Outline:** neutrale Hairline, transparente Flaeche und ruhiger Hover auf `band`; fuer klar abgegrenzte sekundäre Aktionen.
- **Filled Exception:** nur fuer echte Abschlussaktionen wie Formular absenden, Dialog bestaetigen oder einen blockierten Vorgang erneut starten. Die Flaeche verwendet Ink statt Akzentfarbe und darf nie mehrere gleichrangige Buttons in einer Gruppe erzeugen.
- **Danger:** Kontur und Text aus den Danger-Tokens; keine vollflächig rote Standardaktion.
- **State:** `150ms` fuer Farbe/Opacity, Press-in bis `0.97` (runde Aktionsknoepfe) bzw. `0.98` (breite Flaechen); unter `prefers-reduced-motion` keine Skalierung.

**The No Fat Button Rule.** Navigation, Discovery und normale Sekundaeraktionen erscheinen als Text oder Kontur, nicht als grosse gefuellte Flaeche.

**The Back Disc Rule.** Jeder Zurueck-Pfeil und jedes Schliessen-Kreuz, das nur aus einem Icon besteht, ist dieselbe kleine, flache Scheibe (`.back-glyph`): 44 px Tippflaeche, 36 px Scheibe in `--sw-disc` (eine sichtbare Stufe neben Seite und Surface, deckend), 20 px Glyphe, kein Halo, kein Schatten, kein Rahmen. Ueber Fotos weisse Glyphe auf dunkler, halbtransparenter Scheibe (`.back-glyph-on-photo`). Gilt auf Seiten, in Sheets und Panels und auf den Karten. Knoepfe mit Wort („Abbrechen", „Schliessen" als Dialogaktion) bleiben Text. Die Scheibe ist die bewusste, einzige Ausnahme von der No Fat Button Rule: klein, immer gleich, damit Zurueck und Schliessen auf einen Blick gefunden werden, auch in der Sonne. Vorher (2026-11-21 bis 2026-11-28) war Zurueck das blanke Zeichen mit weichem Hof, das Kreuz je Ort verschieden (Ring, eckige Flaeche, Wort); auf Wunsch des Nutzers (Variante „Scheibe", 2026-11-29) vereinheitlicht.

### Chips

- **Unselected:** Surface mit einer feinen Line-Kontur.
- **Selected:** kompakte Ocean-Action-Flaeche mit weissem Text.
- **Use:** Filter, Kategorien und kleine Zustandsauswahl; nie als Ersatz fuer Hauptnavigation oder lange Labels.

### Cards / Containers

- **Spot- und Regionskarten:** bildgefuehrt, ohne umschliessende Flaeche und ohne Ruheschatten. Text sitzt direkt unter dem Bild.
- **Informationskarten:** keine Umrandung. Der Inhalt steht auf dem Grund der Seite; eine Kachel darf sich hoechstens durch einen minimalen Tonwechsel abheben.
- **Empty States:** gestrichelte Hairline, dezente Icon-Tafel und kurze naechste Handlung.
- **Interactive State:** gesamter Kartenlink erhaelt einen klaren Focus-Visible-Ring; Bildzoom oder Opazitaet bleibt subtil.

**The Unframed Tile Rule.** Eine Kachel bekommt keinen Rahmen. Ein Stroke zeichnet ein Kaestchen, und viele Kaestchen zerlegen eine Seite in Fragmente — gerade dort, wo gleichrangige Werte nebeneinander stehen und ohnehin als Gruppe gelesen werden. Abheben darf sich eine Kachel nur durch einen **minimalen Tonwechsel**: genau eine Tonstufe weg vom Grund (`--sw-tile`, 2% der Skala — im Light-Theme dunkler, im Dark-Theme heller; bis 2026-11-17 waren es 4%, die Kachel wirkte damit zu schwer), nie eine zweite Stufe obendrauf, nie Ton und Stroke zusammen, nie ein Schatten. Der Ton traegt dann die ganze Trennung, also braucht die Kachel genug Innenraum, damit die Flaeche ruhig wirkt und nicht eng. Rahmen bleiben den Dingen vorbehalten, die wirklich eine Kante haben: Eingaben, Dialoge, Overlays, Medien.

Bis 2026-11-14 galt hier das Gegenteil (Stroke erlaubt, Flaeche verboten). Beide Fassungen verfolgen dasselbe Ziel — keine Kaestchenseite —, die aktuelle erreicht es leiser.

**The Earned Line Rule.** Trennstriche sind kein Raster. Eine Liste gleichartiger Zeilen (Ausstattung, Angaben, Fakten) trennt durch Abstand, nicht durch Linien. Eine Hairline tritt erst auf, wo ein Wechsel der Art des Inhalts sonst unsichtbar bliebe.

### Inputs / Fields

- **Style:** Surface, neutrale Hairline, gemeinsamer Radius und mindestens `44px` Hoehe.
- **Focus:** klarer Ink-Ring oder bewusstes neutrales Border-Shift; nie gleichzeitig Ring, Border und Glow.
- **Search:** darf als groessere, schwebende Spezialkomponente auftreten. Einzelne Suchfelder bleiben stroke-frei und markieren Fokus durch eine kurze Ink-Unterstreichung.
- **Error / Disabled:** semantischer Text plus Icon oder konkrete Erklaerung; Farbe allein reicht nicht. Disabled bleibt lesbar und verliert Interaktionscursor.

### Notice Panels

- **Structure:** kleines, ruhiges Icon; kurze Ueberschrift; ein bis drei Saetze; optionale Textaktion.
- **Tone:** flaechenlos auf dem Seitengrund. Ein Hinweis traegt hoechstens eine schmale semantische Markierung (Icon, kurze Regel) — eine getoente Flaeche nur dort, wo eine Warnung wirklich den Blick zuerst braucht, und nie fuer einen neutralen Hinweis.
- **Density:** kompakt, aber nicht bannerartig laut. Hinweise duerfen die Fotografie und Hauptinformation nicht optisch dominieren.

### Navigation

- **Header:** transparent ueber Bildwelten und beim Scrollen zu einer ruhigen Surface; Wortmarke zentral oder klar verankert.
- **Active State:** Unterstreichung, Textgewicht oder kurzer Akzentstrich statt gefuellter Tabs.
- **Mobile:** Icon-Aktionen bleiben mindestens `44px`, Labels werden nur ausgeblendet, wenn das Icon eindeutig und mit `aria-label` versehen ist.
- **Daten-Unterseiten:** Info/Daten-Wechsel darf Dashboard-Charakter zeigen, bleibt aber Teil derselben Navigationssprache.

### Editorial Hero

Der Hero ist die Signaturkomponente: vollbreite Fotografie mit gepflegtem Fokuspunkt, optionalem sanftem Parallax und lokaler Kontrastschicht. Fehlende Bilder werden durch ein bewusst gestaltetes, dunkles Kuestenfeld mit sehr dezenter Windbewegung ersetzt. Bildnachweise sind immer sichtbar, aber visuell nachgeordnet.

### Data Instruments

Datenmodule verwenden `figures`, tabellarische Ziffern, kurze Versal-Labels und stabile Spalten. Farbe codiert nur etablierte Skalen oder Status. Diagramme priorisieren Vergleichbarkeit vor Dekoration und bieten Text-/Tabellenalternativen, wo die Grafik allein nicht ausreicht.

### Motion

Die Hauskurve ist `cubic-bezier(0.22, 1, 0.36, 1)` mit `150ms`, `200ms` und `300ms` fuer Zustandswechsel. Redaktionelle Sektionen duerfen einmalig sanft um maximal `24px` einblenden; Hero-Parallax bleibt langsam und wird auf Touchgeraeten sowie bei reduzierter Bewegung deaktiviert. Motion erklaert Zustand oder Tiefe und konkurriert nie mit dem Bild.

Seit 2026-11-25 gibt es eine einzige Umschalter-Familie und eine einzige Umschalter-Bewegung, beide auf der Hauskurve. Design „Ganz rund“: eine runde `band`-Schale, die Wahl auf einer weissen schwebenden Pille (`shadow-card`) in `ink`; Kippschalter sind die runde Spur mit weissem Knopf, eingeschaltet in `ocean-action`. Das gilt fuer `ui/Segmented` (alle Groessen), `ui/Switch` (Burger-Menue) und den Kartenmodus. Einzige Ausnahme (Nutzerwahl 2026-11-27): die Info/Daten-Reiter (`SpotTabs`, auch Uebersicht/Nach Region auf der Suche) bleiben Reiter mit gleitender Unterstreichung in `teal` (Feder ohne Ueberschwingen) — sie wechseln die Seite, nicht eine Einstellung, und sollen nicht wie ein Umschalter aussehen. Bewegung „Dehnen“: Pille und Knopf werden an ihren beiden Kanten gefuehrt, die vordere laeuft zuerst, die hintere `70ms` spaeter (`useStretchIndicator`, `.swd-switch-thumb`), ohne Ueberschwingen. (Vorher: der Schalter-Thumb und die kleinen Umschalter liefen auf `ease-switch` mit Ueberschwingen, Info/Daten ist weiterhin ein Unterstrich, die Segment-Schalter eine 14-px-Schale mit Tinten-Chip. Die runde Form ist bewusst: Pillen und Schalter sind die eine erlaubte Vollrundung neben der 14-px-Ecke.) Panels, Sheets und Zustandswechsel bleiben auf der Hauskurve.

Feste Bewegungsmuster seit 2026-11-24 — Neues nimmt eines davon, statt ein eigenes zu erfinden:

- **Schliessen ist kuerzer als Oeffnen** (`300ms` → `200ms`, `200ms` → `150ms`), damit der Rueckweg nie bremst.
- **Staffel** (`.swd-stagger-item`): Die Elemente eines gerade geoeffneten Panels kommen nacheinander, `8px` von unten, je `+40ms`, hoechstens etwa sechs. Beispiel: die drei Kacheln der mobilen Suche.
- **Burger-Menue am Ausloeser** (`.swd-menu-pop`, seit 2026-12-06): Das Menue erscheint wieder direkt unter dem Burger, rechtsbuendig, als schwebendes Feld (`rounded-card`, `bg-surface`, `shadow-float`, Haarlinien-Rand), etwas groesser als das alte Klappmenue (`24rem` breit, auf dem Handy volle Breite mit `12px` Rand); es blendet in `150ms` ein und waechst dabei aus `97%` von der Ecke am Burger, raus in `120ms`. Der Burger faltet sich waehrenddessen zum Kreuz (`.swd-burger`: aeussere Striche drehen um die Mitte, der mittlere blendet aus) und schliesst es; ausserdem Escape oder ein Tipp daneben. Kein Abdunkeln, kein Zuruecktreten der Seite. Inhalt unveraendert: Fotokopf (Wellenfoto, etwa `128px`, zum Fuss abgedunkelt, weisse Schrift ohne Schatten) mit Initialen, Name und Sportarten oder „Willkommen“ mit hellem Anmelden-Knopf; Zeilen mit feinem grauem Liniensymbol („1 · Fein“, Linie `1.5`, `muted`) in der Reihenfolge Mein Setup, Favoriten, Besuchte Spots, Einstellungen, Daten & Fragen, Kontakt (ohne Konto nur Einstellungen, Daten & Fragen, Kontakt), die aktuelle Seite blass schieferblau hinterlegt; die gestrichelte Kachel „Spot vorschlagen“; im Fuss Dunkler Modus und Sprache. (Vorher, 2026-11-27 bis 2026-12-05: eine Schublade `.swd-drawer`, die von links ueber die ganze Seite glitt, waehrend die Seite dahinter schrumpfte und auf dunklen Grund sank — auf Wunsch des Betreibers zurueck zum Feld am Ausloeser. Davor: ein Kreis aus dem Ausloeser, `.swd-reveal`, Vollbild am Handy und Klappmenue am Desktop.)
- **Burger-Menue am Handy** (`components/MobileMenu.tsx`, seit 2026-12-22): Der Ausloeser ist unter `640px` eine Figur (`PersonIcon`, `18px`) in einem duennen, ungefuellten Ring (`36px`, Linie `1.5px`, Farbe der Kopfzeile, Tippflaeche `44px`) statt der drei Striche; ab `640px` bleiben die Striche. Ein Sheet faehrt von unten ueber die ganze Seite. Oben Wortmarke und Schliessen-Scheibe (`.back-glyph`), darunter Kacheln (`rounded-card`, ohne Rahmen und Schatten): Begruessung oder „Willkommen“ mit Anmelden als Kontur-Pille, dann Profil und Ausruestung (nur mit Konto), Gespeichert, Einstellungen, der angekuendigte Reiseplaner (blass, nicht antippbar), am Fuss Dunkler Modus und „Spot vorschlagen“. Jede Kachel oeffnet eine eigene Seite, deren Schliessen-Scheibe ins Menue zurueckfuehrt. Unter „Spot vorschlagen“ stehen klein und mittig Daten & Fragen, Kontakt und die Rechtsseiten; dieselben Links stehen im Footer, den es in jeder Breite nur ganz unten auf der Startseite gibt. Eigene Toene, weil `--sw-tile` auf reinem Weiss kaum sichtbar ist: `--sw-menu-ground` `#FFFFFF` / `#0E1114`, `--sw-menu-tile` `#F1EEE8` / `#181C21`, dazu `--sw-menu-avatar` und `--sw-menu-outline`; nur fuer dieses Menue. Ab `640px` gilt weiter das Panel ueber der rechten Haelfte (`AccountMenu.tsx`).
- **Ausruestung** (`pages/account/Ausruestung.tsx`, `GearForm.tsx`, seit 2026-12-22): Die Seite oeffnet mit den Sportarten als Kacheln (mit Anzahl der Teile) plus Kleidung & Schutz. Erst darin stehen die Teile, gruppiert nach Art, und der Knopf „Ausruestung hinzufuegen“; er fragt nur noch Art und Produkt. Sportart und Art sind Kacheln (zwei Spalten, `rounded-card bg-tile`, Symbol oben, Wort unten); ein Tipp fuehrt weiter, der Pfeil oben links einen Schritt zurueck. Symbole je Art in `components/GearKindIcon.tsx`, gleiche Strichstaerke wie die uebrigen Icons. Im Katalog steht zuerst die Marke zur Wahl, darunter die Suche; die Trefferliste erscheint erst nach Marke oder Eingabe und scrollt in sich (`max-h-72`). Neopren hat keine Produktliste: Marke mit Vorschlaegen, Dicke als Chips, Groesse. Hat ein Produkt nur eine Groesse, ist sie gleich gewaehlt.
- **Hinweis unten** (`components/SavedNotice.tsx`, seit 2026-12-22): Ein schwebendes Feld am unteren Rand (`rounded-card`, `bg-surface`, `shadow-float`) sagt einem Gast einmalig, wo seine Spots liegen, oder dass der Browser sie entfernt hat. Er sperrt nichts und hat immer ein Schliessen-Kreuz.
- **Pfeil und Kreuz auf den Kontoseiten** (`AccountLayout`, seit 2026-12-22): Oben links geht der Pfeil genau einen Schritt zurueck (ins Menue, zur vorigen Seite, zum vorigen Schritt eines Formulars), oben rechts verlaesst das Kreuz den Bereich ganz. Beim Schritt zurueck steht das Handy-Menue sofort da; es faehrt nur beim Oeffnen ueber den Burger hoch.
- **Gezeitenwechsel** (`lib/themeWave.ts`, seit 2026-12-22): Der Schalter „Dunkler Modus“ im Handy-Menue und der in den Einstellungen (`ThemeToggle.tsx`) lassen das dunkle Bild in `450ms` von unten aufsteigen, mit einer Wellenkante (Hoehe `14px`, Laenge `195px`, `cubic-bezier(0.65, 0, 0.35, 1)`); zurueck laeuft sie genauso wieder ab. Bei reduzierter Bewegung oder ohne View Transitions wechselt das Theme sofort.
- **Gedehnte Flaeche** (`useStretchIndicator`): Die Pille jedes Umschalters gleitet zur neuen Option, die vordere Kante zuerst, die hintere `70ms` spaeter; der Knopf der Kippschalter genauso.
- **Abfrage statt Seitenwechsel**: Ein Schalter, der seinen Zustand in den Link schreibt (`?fokus=welle`, Windfenster), laesst die Seite an ihrer Stelle; nur ein neuer Pfad springt nach oben (`ScrollManager`).
- **Wachsende Suche**: Am PC faehrt die Such-Pill in `200ms` zur vollen Leiste aus, das Panel faellt `80ms` spaeter `6px` herein. Vorher: `70–140ms` Einblenden, das eher sprang als sich bewegte.
- **Druck** auf runde Aktionsknoepfe: weich in `150ms` auf `0.97`, Fuellung blendet ueber. Ohne Transform-Uebergang sprang der Knopf.

- **Fall-In** (`.swd-drop`): kleine Panels und Hinweise unter ihrem Ausloeser (Sortieren-Dropdown, Gueltigkeit der Vorhersage) blenden ein und setzen sich `6px` nach unten.
- **Dialoge** (`ui/Modal`): Die Karte waechst von `0.96`, der Scrim blendet.
- **Info ↔ Daten**: Heller und dunkler Untergrund blenden in `300ms` ineinander, der alte Inhalt geht in `100ms`, der neue kommt in `200ms`. Vorher sprang der Grund in einem Frame von Hell auf Dunkel.
- **Fotos** (`useImageReveal`): blenden nach dem Laden ein und setzen sich von `1.04` auf `1`. Bilder aus dem Cache erscheinen sofort.
- **Vom Rand herein**: Die Karte-Pill steigt einmal vom unteren Rand auf. Der Zurueck-Pfeil gleitet seit 2026-11-25 nicht mehr herein (er las sich wie ein zweiter Knopf): Auf der Spotseite ist es EIN Pfeil, der an seiner Stelle oben links stehen bleibt und mitscrollt, ueber dem Foto weiss auf dunkler Scheibe, ueber Inhalt auf der gemeinsamen Scheibe (`.back-glyph`, seit 2026-11-29; vorher `.back-glyph-disc` in Seitenfarbe nur hier). Auf den Textseiten blendet die angeheftete Kopie nur noch ein.
- **Wellenzeichen nach Hoehe** (`SizedWaveIcon`, gewaehlt 2026-11-25): Das Wellen-Icon im Meteogramm wechselt mit der Wellenhoehe seine Gestalt und waechst leicht mit, auf einer festen Skala: unter 0,5 m Kraeuseln (17 px), 0,5–1 m flacher Buckel (19 px), 1–2 m steile Welle, deren Front bis zur Wasserlinie zurueckfaellt (21 px), 2–3 m der volle Brecher (23 px), ab 3 m Brecher mit Gischt (26 px). Kurz davor wurde das Zeichen stattdessen flachgedrueckt; das war nicht gewollt.
- **Checkbox/Radio** sind gezeichnet statt nativ eingefaerbt: Das echte Input bleibt das Bedienelement, die blaue Flaeche waechst aus der Mitte, Haken oder Punkt folgen `90ms` spaeter. Ausnahme vom Radius: Die Box hat `6px`, weil der Kartenradius sie bei `20px` Groesse zum Kreis machen wuerde.
- **Optimistisches Speichern** (gewaehlt 2026-12-07, Variante A): Favorit und „Spot besucht“ wechseln beim Tippen, nicht erst nach der Serverantwort. Beim Favoriten steigt die Fuellung in `300ms` von unten im Lesezeichen auf (`.swd-fill-up`), bei „besucht“ waechst die Ink-Scheibe aus der Mitte und die Glyphe wird `90ms` spaeter weiss (`.swd-grow-disc`, wie die Checkboxen). Lehnt der Server ab, laeuft dieselbe Bewegung rueckwaerts und eine sachliche Zeile faellt `6px` herein (`.swd-drop-in`), die nach `5s` geht; kein Zittern, kein roter Knopf. Waehrend eine Anfrage laeuft, wird ein zweiter Tipp ignoriert, der Knopf wird dabei nicht ausgegraut. Nicht optimistisch sind Aktionen, deren falsches „erledigt“ schaden wuerde: Spot zurueckziehen, Profil und Rueckmeldungen. Vorher war der Knopf bis zur Antwort gesperrt und halbtransparent. Dasselbe Muster gilt fuer bestehende optimistische Stellen: „Hilfreich“ hebt den Pfeil `2px` an, ohne Skalierung (vorher `scale-125`), die Zahl rollt von unten ein (`.swd-count-in`), und eine Ablehnung zeigt die Zeile sichtbar (vorher nur fuer Screenreader). Ein eigener Kommentar klappt beim Loeschen in `250ms` zusammen (`.swd-collapse`) und wird erst nach der Bestaetigung aus der Liste genommen; eine Ablehnung klappt ihn mit Grund wieder auf (vorher verschwand er sofort und kam bei einem Fehler nicht zurueck).
- **Ladeplatzhalter in Listenform**: Die Kontolisten (Gespeicherte Spots, Besuchte Spots) zeigen beim Laden Zeilen in der Form und Hoehe der echten Eintraege (`ListRowsSkeleton`) statt „Lädt …“.
- Der gewaehlte Tag in der Tagesuebersicht traegt einen Rahmen, der sich wie die Segment-Flaeche zum naechsten Tag dehnt. Vorher hatte der gewaehlte Tag gar keine sichtbare Markierung.

- **Ansichtswechsel** (`.swd-view-in`): Mehrere Lesarten derselben Daten (Windmonate: Raster ↔ Kurve ↔ Jahresuhr, die Jahresuhr seit 2026-11-28) wechseln ueber den Segment-Umschalter, die neue Ansicht blendet `4px` von unten ein.
- **Welle** (Jahresuhr der Windmonate, gewaehlt 2026-11-28): Der gewaehlte Viertelmonat waechst aus dem Ring heraus, seine Nachbarn wachsen wie unter einer Lupe ein Stueck mit (Anteile 1 · 0,4 · 0,14). Wachsen `300ms`, Zuruecksinken `200ms`, Hauskurve; jedes Segment setzt dort fort, wo es gerade steht, damit ein gehaltener Finger fliessend von Segment zu Segment gleitet. Die Mitte zeigt nur den Wert, kein Datum und keine Flaeche. Auf der Uhr scrollt die Seite nicht (`touch-none`), damit der Finger gefuehrt bleibt. Die uebrigen Segmente werden nicht abgedunkelt.
- **Aufenthalts-Band** (Kalender „Wann?“ der Suche, gewaehlt 2026-12-02): Ein gewaehlter Zeitraum ist ein durchgehendes Band hinter den Tagen, Anreise und Abreise sind gefuellte Kreise; das Band endet rund am Wochen- und Monatsrand und laeuft in der naechsten Zeile weiter (`.swd-range-band`, `search/RangeBand.tsx`). Vorher hatte jeder Tag seinen eigenen hellen Kreis, der Zeitraum zerfiel in Punkte. Das Band ist `36px` hoch und damit niedriger als die `44px`-Kreise, damit neben den Enden keine Ecke sichtbar wird; die Stuecke der einzelnen Tage ueberlappen um einen Pixel und die Farbe ist deckend (Akzent 16 % in den Grund des Kalenders gemischt, `surface`), damit das Band durchgehend wirkt, ohne helle Fugen und ohne dunklere Striche an den Ueberlappungen. Sobald die Abreise gewaehlt ist, laeuft das Band Tag fuer Tag von der Anreise zur Abreise (`250ms` gesamt, gleichmaessig verteilt) und die Abreise fuellt sich, wenn es ankommt. Erst danach, nach `350ms` Stehen, in denen Band und Tageszahl lesbar bleiben, oeffnet die gefuehrte Suche „Welche Sportart?“; der erste Tipp allein wartet auf die Abreise. Unter reduzierter Bewegung blendet das Band nur ein und die Suche geht nach `300ms` weiter. (Abgestimmt am 2026-12-02: `300ms` + `450ms` war zu langsam, `200ms` + `200ms` zu schnell, um die Tage zu lesen.) Unter dem Kalender steht mittig eine Zeile mit der Zahl der Tage („4 Tage ausgewählt“, Anreise und Abreise mitgezaehlt; nur Anreise: „1 Tag ausgewählt · Abreise wählen“), `ui`, Muted, die Zahl in Ink halbfett; sie behaelt ihre Hoehe auch leer, damit der Kalender nicht springt. Beim Antippen bzw. Klicken der Abreise zaehlt die Zahl mit dem laufenden Band mit (1, 2, 3 … Tage). Der Zeitraum laesst sich auch ziehen, mit dem Finger wie mit gedrueckter Maustaste: auf die Anreise druecken, ueber die Tage gleiten, an der Abreise loslassen; Band und Zahl folgen live, ein gezogener Zeitraum laeuft danach nicht noch einmal an. Blosses Darueberfahren mit der Maus zeichnet nichts (eine Vorschau ohne gedrueckte Taste war am 2026-12-02 kurz drin und wurde verworfen). Auf den Kalendertagen scrollt die Seite deshalb nicht (`touch-none`), und ein Druck, der auf einem Tag beginnt, gehoert allein dem Kalender: Das Wischen-zum-Schliessen der mobilen Suche springt dabei nicht an, auch wenn der Finger in die naechste Woche nach unten zieht. (Zuerst hatte das Band volle Zellhoehe und zeichnete ein Rechteck um die Enden.)

Daten-Tab seit 2026-11-25:
- **Platzhalter in Endgroesse**: Was nachlaedt, zeigt sofort einen Platzhalter in genau seiner spaeteren Hoehe und blendet dann ueber (`.swd-fade-in`, `200ms`). Darunter verschiebt sich nichts.
- **Auswahl gleitet**: Die Markierung des gewaehlten Tages, die Auswahlspalte im Meteogramm und der Rahmen im Tagesband gleiten zur neuen Stelle. Ein Tipp auf einen Tag faehrt das Meteogramm in `450ms` abbremsend dorthin.
- **Werte wechseln weich**: Nur die grosse Windzahl rollt wie ein Zaehlwerk. Alle anderen Werte, die der Auswahl folgen, blenden aus leichter Unschaerfe ein (`.swd-soft-swap`, `300ms`). Die Sonne wandert leicht verzoegert auf ihrem Bogen nach.
- **Jetzt-Punkt** (`.swd-breathe`): Der aktuelle Pegel in den Gezeiten sendet einen leisen Ring aus. Das ist die einzige Dauerbewegung der Seite.

Unter `prefers-reduced-motion` bleibt von allen Mustern nur das Ueberblenden.

## Do's and Don'ts

### Do:

- **Do** beginne Discovery-Seiten mit einem starken Bild, einer klaren Ortsidee und nur einer primaeren Such- oder Stoeberhandlung.
- **Do** nutze echte Spot-Fotografie mit gepflegtem Fokuspunkt, responsivem Crop, Alt-Text und sichtbarer Attribution.
- **Do** halte Light und Dark Mode gleich mild; pruefe Text, Icons, Konturen und Bild-Overlays in beiden Modi.
- **Do** kombiniere kleine UI-Schrift mit grossen Orts- und Kapitelueberschriften.
- **Do** nutze Textaktionen und Unterstreichungen als Standard; Konturbuttons sind die naechste Eskalationsstufe.
- **Do** trenne Inhalte mit Raum, Tonbaendern und Hairlines, bevor ein Schatten eingesetzt wird.
- **Do** verwende Hinweisfelder mit dezenten Icons, klarer Aussage und einer konkreten naechsten Handlung.
- **Do** bewahre mindestens `44px` grosse Touch-Ziele und einen sichtbaren Keyboard-Fokus.
- **Do** verwende Dashboard-Dichte nur fuer Daten, Vergleiche und operative Kontrollen.

### Don't:

- **Don't** verwende knallige, neonartige oder grossflaechig gesaettigte Farben.
- **Don't** baue Reihen aus schweren, gefuellten Buttons. Eine gefuellte Aktion ist eine seltene Ausnahme fuer einen eindeutigen Abschluss.
- **Don't** packe Spotkarten in weisse Boxen mit Standardschatten; Bild und Typografie tragen die Karte.
- **Don't** verwende MADE Mountain ausserhalb der Wortmarke oder Manrope als sichtbare zweite Fliesstextschrift.
- **Don't** erfinde neue Radien, Blautoene, Schatten, Containerbreiten oder freie Schriftgroessen.
- **Don't** behandle Orange oder Datengruen als generische CTA- oder Statusfarbe.
- **Don't** ueberfrachte Editorial-Seiten mit Dashboard-Modulen oder Datenansichten mit dekorativen Travel-Layouts.
- **Don't** verstecke wichtige Bedeutung ausschliesslich in Farbe, Icon oder Bewegung.
- **Don't** lege Text direkt auf unruhige Bilder, wenn der lokale Kontrast nicht stabil lesbar ist.
- **Don't** verwende Scroll-Animationen, Parallax oder Press-Effekte ohne Reduced-Motion-Fallback.
