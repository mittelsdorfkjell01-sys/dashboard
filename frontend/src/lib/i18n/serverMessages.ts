import { currentLocale } from "./locale";

/**
 * English for the German messages the public API sends in `detail`.
 *
 * The API speaks German (the admin reads the same messages), so English
 * readers get them translated here rather than through a second API contract.
 * Keyed by the exact German sentence from app/api, app/account and
 * app/community; a message missing here is shown in German rather than not
 * at all. The admin back office stays German (currentLocale answers "de").
 */
const EN: Record<string, string> = {
  "Beschreibe die Änderung mit 3 bis 2000 Zeichen.": "Describe the change in 3 to 2000 characters.",
  "Bestätigungslink ist ungültig oder abgelaufen.": "The confirmation link is invalid or has expired.",
  "Bitte akzeptiere die Nutzungsbedingungen und bestätige damit dein Mindestalter.": "Please accept the terms of use, which also confirms your minimum age.",
  "Bitte bestätige zuerst deine E-Mail-Adresse über den Link in der Mail.": "Please confirm your email address first using the link in the email.",
  "Bitte bestätige zuerst deine E-Mail-Adresse.": "Please confirm your email address first.",
  "Bitte den Lizenzbedingungen zustimmen.": "Please agree to the licence terms.",
  "Bitte die gefahrenen Bedingungen beschreiben.": "Please describe the conditions you rode in.",
  "Bitte eine gültige E-Mail eingeben.": "Please enter a valid email address.",
  "Bitte gib Region und Kartenposition zusammen an.": "Please give the region and the map position together.",
  "Bitte gib einen Spotnamen ein.": "Please enter a spot name.",
  "Das Enddatum darf nicht vor dem Startdatum liegen.": "The end date cannot be before the start date.",
  "Das Passwort ist falsch.": "The password is wrong.",
  "Das aktuelle Passwort ist falsch.": "The current password is wrong.",
  "Der Anbieter hat keine bestätigte E-Mail-Adresse übermittelt.": "The provider did not send a confirmed email address.",
  "Der Anmeldedienst ist gerade nicht erreichbar.": "The sign-in service cannot be reached right now.",
  "Der Kommentar, auf den geantwortet wird, existiert nicht.": "The comment being replied to does not exist.",
  "Der Tipp darf nicht leer sein.": "The tip cannot be empty.",
  "Der minimale Wind darf nicht über dem maximalen Wind liegen.": "The minimum wind cannot be above the maximum wind.",
  "Die Anmeldung konnte nicht bestätigt werden.": "Sign-in could not be confirmed.",
  "Die Anmeldung wurde vom Anbieter abgelehnt.": "Sign-in was declined by the provider.",
  "Die minimale Wellenhöhe darf nicht über der maximalen Wellenhöhe liegen.": "The minimum wave height cannot be above the maximum wave height.",
  "Die neue Adresse ist bereits deine aktuelle Adresse.": "The new address is already your current address.",
  "Diese Anmeldung ist nicht eingerichtet.": "This sign-in method is not set up.",
  "Diese E-Mail-Adresse ist nicht verfügbar.": "This email address is not available.",
  "Diesen Spot gibt es bereits. Bitte suche ihn zuerst im Katalog.": "This spot already exists. Please look for it in the catalogue first.",
  "Dieses Konto ist nicht aktiv.": "This account is not active.",
  "E-Mail oder Passwort ist falsch.": "Email or password is wrong.",
  "E-Mail-Adressen werden über die Bestätigungsfunktion geändert.": "Email addresses are changed through the confirmation function.",
  "E-Mail-Benachrichtigungen sind derzeit nicht verfügbar.": "Email notifications are not available at the moment.",
  "Ein Besuch kann nicht in der Zukunft liegen.": "A visit cannot be in the future.",
  "Ein Reisetag liegt außerhalb des Reisezeitraums.": "A trip day is outside the trip period.",
  "Ein Reisetag liegt außerhalb des neuen Reisezeitraums.": "A trip day is outside the new trip period.",
  "Ein bestehender Spot-Tag liegt außerhalb des neuen Reisezeitraums.": "An existing spot day is outside the new trip period.",
  "Ein geplanter Spot-Tag liegt außerhalb des Reisezeitraums.": "A planned spot day is outside the trip period.",
  "Eine Reise darf höchstens 31 Tage umfassen.": "A trip can cover at most 31 days.",
  "Fahrzeiten sind gerade nicht verfügbar.": "Travel times are not available right now.",
  "Für diese E-Mail existiert bereits ein Konto.": "An account already exists for this email.",
  "Für diese E-Mail-Adresse läuft gerade ein Adresswechsel.": "An address change is already in progress for this email address.",
  "Geteilte Reise nicht gefunden.": "Shared trip not found.",
  "Jeder Spot benötigt einen geplanten Reisetag.": "Every spot needs a planned trip day.",
  "Kommentar nicht gefunden.": "Comment not found.",
  "Konto nicht gefunden.": "Account not found.",
  "Lege ein Passwort fest, um dein Konto zu bestätigen.": "Set a password to confirm your account.",
  "Mindestens ein Spot ist nicht öffentlich verfügbar.": "At least one spot is not publicly available.",
  "Nur eigene Kommentare lassen sich löschen.": "You can only delete your own comments.",
  "Nur ungeprüfte Vorschläge können zurückgezogen werden.": "Only suggestions that have not been reviewed can be withdrawn.",
  "Orte aus OpenStreetMap sind momentan nicht verfügbar.": "Places from OpenStreetMap are not available at the moment.",
  "Orte werden bereits aktualisiert. Bitte gleich erneut versuchen.": "Places are already being updated. Please try again in a moment.",
  "Passwort-Zurücksetzen ist derzeit nicht verfügbar.": "Password reset is not available at the moment.",
  "Pro Reisetag ist nur ein Hauptspot möglich.": "Only one main spot is possible per trip day.",
  "Region nicht gefunden.": "Region not found.",
  "Registrierung ist derzeit nicht verfügbar.": "Registration is not available at the moment.",
  "Reise nicht gefunden.": "Trip not found.",
  "Spot nicht gefunden.": "Spot not found.",
  "Ungültige Anfrage.": "Invalid request.",
  "Ungültige Seitengröße.": "Invalid page size.",
  "Ungültiger Korrekturbereich.": "Invalid correction area.",
  "Ungültiger Spot für die Korrektur.": "Invalid spot for the correction.",
  "Vorschlag nicht gefunden.": "Suggestion not found.",
  "Zu viele Anfragen. Bitte in einigen Minuten erneut versuchen.": "Too many requests. Please try again in a few minutes.",
  "Zurücksetzungslink ist ungültig oder abgelaufen.": "The reset link is invalid or has expired.",
};

/** The server's message in the reader's language, where a translation exists. */
export function localizeServerMessage(message: string): string {
  if (currentLocale() !== "en") return message;
  return EN[message.trim()] ?? message;
}
