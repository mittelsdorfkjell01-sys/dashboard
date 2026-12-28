import type { PlainTranslationKey } from "./i18n";
import { pick } from "./i18n/locale";

/**
 * The sections of the five info and legal pages, as data.
 *
 * Two readers: the pages render their headings (and anchors) from these lists,
 * and the burger menu's search indexes them. One list, so a renamed or added
 * section cannot leave the search pointing at a heading that no longer exists.
 *
 * Anchors are part of the URL contract — identical in every language. The
 * legal pages keep their prose in the page files, out of the catalogue, so
 * their titles sit here as German (binding) and English (convenience) pairs;
 * the help and contact pages are translated, so theirs are catalogue keys.
 */

// --- /fragen ---------------------------------------------------------------

export const HELP_ANCHOR = {
  safety: "sicherheit",
  project: "projekt",
  spots: "spots",
  weather: "wetter",
  season: "saison",
  map: "karte",
  account: "konto",
  contribute: "mitmachen",
  /** Entry-level anchors, linked from outside the page or from other answers. */
  regionUnknown: "regionale-windverfuegbarkeit",
  windMonths: "windmonate-suche",
  savedSpots: "gespeicherte-spots",
  spotSuggest: "spot-vorschlagen",
  community: "community-beitraege",
  mapSources: "kartenquellen",
} as const;

/**
 * Navigation order of the help page: every section, including the
 * hand-laid-out ones.
 *
 * `key` is the one-word keyword the sticky column shows (it has 13.5rem to
 * work with); `title` is the section's own heading, which the bottom jump menu
 * shows because it has the width for it. Both are what the filters match, so
 * "Gezeiten" finds "Wetter, Wellen & Gezeiten".
 */
export const HELP_JUMP: { id: string; key: PlainTranslationKey; title: PlainTranslationKey }[] = [
  { id: HELP_ANCHOR.safety, key: "help.jump.safety", title: "help.section.safety" },
  { id: HELP_ANCHOR.project, key: "help.jump.project", title: "help.section.project" },
  { id: HELP_ANCHOR.spots, key: "help.jump.spots", title: "help.section.spots" },
  { id: HELP_ANCHOR.weather, key: "help.jump.weather", title: "help.section.weather" },
  { id: HELP_ANCHOR.season, key: "help.jump.season", title: "help.section.season" },
  { id: HELP_ANCHOR.map, key: "help.jump.map", title: "help.section.map" },
  { id: HELP_ANCHOR.account, key: "help.jump.account", title: "help.section.account" },
  { id: HELP_ANCHOR.contribute, key: "help.jump.contribute", title: "help.section.contribute" },
];

// --- /kontakt --------------------------------------------------------------

export const CONTACT_TOPICS_ANCHOR = "themen";

// --- legal pages -----------------------------------------------------------

export interface LegalSection {
  id: string;
  /** German, the binding text. */
  title: string;
  /** English convenience translation. */
  title_en: string;
}

export const IMPRESSUM_SECTIONS = [
  { id: "angaben", title: "Angaben gemäß § 5 DDG", title_en: "Information pursuant to § 5 DDG" },
  { id: "kontakt", title: "Kontakt", title_en: "Contact" },
  { id: "verantwortlich", title: "Verantwortlich für den Inhalt", title_en: "Responsible for the content" },
] as const satisfies readonly LegalSection[];

export const DATENSCHUTZ_SECTIONS = [
  { id: "verantwortlicher", title: "1. Verantwortlicher und Datenschutzkontakt", title_en: "1. Controller and data protection contact" },
  { id: "websiteaufruf", title: "2. Websiteaufruf, Server-Protokolle und Missbrauchsschutz", title_en: "2. Visiting the website, server logs and abuse protection" },
  { id: "konto", title: "3. Konto, Bestätigung, Anmeldung und Passwortwiederherstellung", title_en: "3. Account, confirmation, sign-in and password recovery" },
  { id: "einstellungen", title: "4. Gespeicherte Spots, Sportarten, Einheiten und persönliche Einstellungen", title_en: "4. Saved spots, sports, units and personal settings" },
  { id: "setup", title: "5. Fahrprofil und Ausrüstung (Personalisierung)", title_en: "5. Riding profile and gear (personalisation)" },
  { id: "beitraege", title: "6. Spotvorschläge und Community-Beiträge", title_en: "6. Spot suggestions and community contributions" },
  { id: "reichweite", title: "7. Nutzungsereignisse und Reichweitenmessung", title_en: "7. Usage events and audience measurement" },
  { id: "cookies", title: "8. Cookies und lokale Speicherung", title_en: "8. Cookies and local storage" },
  { id: "dienste", title: "9. Dienste und Empfänger (Auftragsverarbeiter)", title_en: "9. Services and recipients (processors)" },
  { id: "drittlaender", title: "10. Übermittlung in Drittländer", title_en: "10. Transfers to third countries" },
  { id: "speicherdauer", title: "11. Speicherdauer, Kontolöschung und Backups", title_en: "11. Retention, account deletion and backups" },
  { id: "rechtsgrundlagen", title: "12. Rechtsgrundlagen im Überblick", title_en: "12. Legal bases at a glance" },
  { id: "rechte", title: "13. Ihre Rechte und zuständige Aufsichtsbehörde", title_en: "13. Your rights and the competent supervisory authority" },
] as const satisfies readonly LegalSection[];

export const TERMS_SECTIONS = [
  { id: "anbieter", title: "1. Anbieter und Angebot", title_en: "1. Provider and service" },
  { id: "verfuegbarkeit", title: "2. Leistung und Verfügbarkeit", title_en: "2. Service and availability" },
  { id: "konto", title: "3. Konto und Mindestalter", title_en: "3. Account and minimum age" },
  { id: "nutzerinhalte", title: "4. Nutzerinhalte und Regeln", title_en: "4. User content and rules" },
  { id: "rechte", title: "5. Rechte an Inhalten", title_en: "5. Rights to content" },
  { id: "moderation", title: "6. Moderation und Entfernung", title_en: "6. Moderation and removal" },
  { id: "meldung", title: "7. Meldung rechtswidriger Inhalte (Notice-and-Action)", title_en: "7. Reporting illegal content (notice and action)" },
  { id: "haftung", title: "8. Haftung und Hinweise", title_en: "8. Liability and notes" },
  { id: "beendigung", title: "9. Beendigung", title_en: "9. Termination" },
  { id: "aenderungen", title: "10. Änderungen dieser Bedingungen", title_en: "10. Changes to these terms" },
  { id: "recht", title: "11. Anwendbares Recht", title_en: "11. Applicable law" },
] as const satisfies readonly LegalSection[];

/** The terms' last section is the translated accessibility statement, so its
 *  title is a catalogue key (`terms.accessibility.q`), not a string here. */
export const TERMS_ACCESSIBILITY_ANCHOR = "barrierefreiheit";

export type ImpressumSectionId = (typeof IMPRESSUM_SECTIONS)[number]["id"];
export type DatenschutzSectionId = (typeof DATENSCHUTZ_SECTIONS)[number]["id"];
export type TermsSectionId = (typeof TERMS_SECTIONS)[number]["id"];

/** Title of a legal section by id — the page renders through this, so it can
 *  only ever show a heading the search index also knows. */
export function legalTitle(list: readonly LegalSection[], id: string): string {
  const found = list.find((s) => s.id === id);
  if (!found) throw new Error(`Unknown legal section: ${id}`);
  return pick(found.title, found.title_en);
}
