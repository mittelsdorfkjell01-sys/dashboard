"""English for the German messages the public API sends.

The API writes its messages in German: the admin back office reads the same
ones and stays German. Visitors who read the site in English send
``Accept-Language: en`` (the frontend sets it from the chosen site language),
and :class:`PublicMessageLocaleMiddleware` swaps the ``detail`` of an error
response for its English version here. One table, next to the code that raises
the messages; ``tests/test_public_messages.py`` fails when a public German
message has no entry.

Only error responses outside ``/admin`` are touched. A message without an entry
is sent unchanged, in German, rather than hidden.
"""

from __future__ import annotations

import json
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

EN: dict[str, str] = {
    "Auf diesen Kommentar gibt es bereits Antworten. Damit keine fremden Beiträge verschwinden, entfernt ihn der Betreiber auf Anfrage.": "This comment already has replies. So that other people's posts do not disappear, the operator removes it on request.",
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
    "CSRF-Prüfung fehlgeschlagen.": "Security check failed. Please reload the page and try again.",
    "Das Enddatum darf nicht vor dem Startdatum liegen.": "The end date cannot be before the start date.",
    "Das Passwort ist falsch.": "The password is wrong.",
    "Das aktuelle Passwort ist falsch.": "The current password is wrong.",
    "Datendienst vorübergehend nicht verfügbar. Bitte erneut versuchen.": "The data service is temporarily unavailable. Please try again.",
    "Der Anbieter hat keine bestätigte E-Mail-Adresse übermittelt.": "The provider did not send a confirmed email address.",
    "Der Anmeldedienst ist gerade nicht erreichbar.": "The sign-in service cannot be reached right now.",
    "Der Kommentar, auf den geantwortet wird, existiert nicht.": "The comment being replied to does not exist.",
    "Der Tipp darf nicht leer sein.": "The tip cannot be empty.",
    "Der minimale Wind darf nicht über dem maximalen Wind liegen.": "The minimum wind cannot be above the maximum wind.",
    "Die Anmeldung konnte nicht bestätigt werden.": "Sign-in could not be confirmed.",
    "Die Anmeldung wurde vom Anbieter abgelehnt.": "Sign-in was declined by the provider.",
    "Die Passwort-Sicherheitsprüfung ist gerade nicht erreichbar. Bitte erneut versuchen.": "The password security check cannot be reached right now. Please try again.",
    "Die minimale Wellenhöhe darf nicht über der maximalen Wellenhöhe liegen.": "The minimum wave height cannot be above the maximum wave height.",
    "Die neue Adresse ist bereits deine aktuelle Adresse.": "The new address is already your current address.",
    "Diese Anmeldung ist nicht eingerichtet.": "This sign-in method is not set up.",
    "Diese E-Mail-Adresse ist nicht verfügbar.": "This email address is not available.",
    "Diesen Spot gibt es bereits. Bitte suche ihn zuerst im Katalog.": "This spot already exists. Please look for it in the catalogue first.",
    "Dieses Konto ist nicht aktiv.": "This account is not active.",
    "Dieses Passwort ist aus einem Datenleck bekannt. Bitte wähle ein anderes.": "This password is known from a data breach. Please choose another one.",
    "Dieses Passwort ist zu häufig. Bitte wähle ein anderes.": "This password is too common. Please choose another one.",
    "E-Mail darf nicht leer sein.": "Email cannot be empty.",
    "E-Mail konnte derzeit nicht versendet werden.": "The email could not be sent right now.",
    "E-Mail oder Passwort ist falsch.": "Email or password is wrong.",
    "E-Mail-Adressen werden über die Bestätigungsfunktion geändert.": "Email addresses are changed through the confirmation function.",
    "E-Mail-Benachrichtigungen sind derzeit nicht verfügbar.": "Email notifications are not available at the moment.",
    "E-Mail-Versand ist derzeit nicht eingerichtet.": "Sending email is not set up at the moment.",
    "Ein Besuch kann nicht in der Zukunft liegen.": "A visit cannot be in the future.",
    "Ein Kommentar braucht Text.": "A comment needs some text.",
    "Ein Reisetag liegt außerhalb des Reisezeitraums.": "A trip day is outside the trip period.",
    "Ein Reisetag liegt außerhalb des neuen Reisezeitraums.": "A trip day is outside the new trip period.",
    "Ein Spot darf pro Reisetag nur einmal vorkommen.": "A spot can appear only once per trip day.",
    "Ein bestehender Spot-Tag liegt außerhalb des neuen Reisezeitraums.": "An existing spot day is outside the new trip period.",
    "Ein geplanter Spot-Tag liegt außerhalb des Reisezeitraums.": "A planned spot day is outside the trip period.",
    "Eine Reise darf höchstens 31 Tage umfassen.": "A trip can cover at most 31 days.",
    "Fahrzeiten sind gerade nicht verfügbar.": "Travel times are not available right now.",
    "Für diese E-Mail existiert bereits ein Konto.": "An account already exists for this email.",
    "Für diese E-Mail-Adresse läuft gerade ein Adresswechsel.": "An address change is already in progress for this email address.",
    "Geteilte Reise nicht gefunden.": "Shared trip not found.",
    "Jeder Reisetag darf nur einmal angelegt werden.": "Each trip day can be added only once.",
    "Jeder Spot benötigt einen geplanten Reisetag.": "Every spot needs a planned trip day.",
    "Kommentar nicht gefunden.": "Comment not found.",
    "Konto nicht gefunden oder deaktiviert.": "Account not found or deactivated.",
    "Konto nicht gefunden.": "Account not found.",
    "Lege ein Passwort fest, um dein Konto zu bestätigen.": "Set a password to confirm your account.",
    "Mindestens ein Spot ist nicht öffentlich verfügbar.": "At least one spot is not publicly available.",
    "Name darf nicht leer sein.": "Name cannot be empty.",
    "Nicht angemeldet oder Sitzung abgelaufen.": "Not signed in, or your session has expired.",
    "Nicht angemeldet.": "Not signed in.",
    "Nur eigene Kommentare lassen sich löschen.": "You can only delete your own comments.",
    "Nur ungeprüfte Vorschläge können zurückgezogen werden.": "Only suggestions that have not been reviewed can be withdrawn.",
    "Orte aus OpenStreetMap sind momentan nicht verfügbar.": "Places from OpenStreetMap are not available at the moment.",
    "Orte werden bereits aktualisiert. Bitte gleich erneut versuchen.": "Places are already being updated. Please try again in a moment.",
    "Passwort-Zurücksetzen ist derzeit nicht verfügbar.": "Password reset is not available at the moment.",
    "Pro Reisetag ist nur ein Hauptspot möglich.": "Only one main spot is possible per trip day.",
    "Region nicht gefunden.": "Region not found.",
    "Registrierung ist derzeit nicht verfügbar.": "Registration is not available at the moment.",
    "Reise nicht gefunden.": "Trip not found.",
    "Sitzung ungültig oder abgelaufen.": "Session invalid or expired.",
    "Spot nicht gefunden.": "Spot not found.",
    "Ungültige Anfrage.": "Invalid request.",
    "Ungültige Seitengröße.": "Invalid page size.",
    "Ungültiger Korrekturbereich.": "Invalid correction area.",
    "Ungültiger Request-Ursprung.": "Invalid request origin.",
    "Ungültiger Spot für die Korrektur.": "Invalid spot for the correction.",
    "Vorschlag nicht gefunden.": "Suggestion not found.",
    "Zu viele Anfragen. Bitte in einigen Minuten erneut versuchen.": "Too many requests. Please try again in a few minutes.",
    "Zurücksetzungslink ist ungültig oder abgelaufen.": "The reset link is invalid or has expired.",
}


def localize(message: str, language: str) -> str:
    """``message`` in ``language`` where an English version exists."""
    if language != "en":
        return message
    return EN.get(message.strip(), message)


def request_language(accept_language: str | None) -> str:
    """``"en"`` when the first listed language is English, else ``"de"``.

    The frontend sends exactly one tag; a browser default list such as
    ``en-GB,en;q=0.9,de;q=0.8`` is read by its first entry.
    """
    if not accept_language:
        return "de"
    first = accept_language.split(",", 1)[0].split(";", 1)[0].strip().lower()
    return "en" if first == "en" or first.startswith("en-") else "de"


def _localize_detail(detail: Any, language: str) -> Any:
    if isinstance(detail, str):
        return localize(detail, language)
    if isinstance(detail, dict) and isinstance(detail.get("message"), str):
        return {**detail, "message": localize(detail["message"], language)}
    return detail


class PublicMessageLocaleMiddleware:
    """Translate the ``detail`` of public JSON error responses for English readers.

    Pure ASGI, so it also covers responses produced by other middleware (CSRF)
    and exception handlers, and leaves streaming success responses untouched.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("path", "").startswith("/admin"):
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        raw = headers.get(b"accept-language")
        language = request_language(raw.decode("latin-1") if raw else None)
        if language != "en":
            await self.app(scope, receive, send)
            return

        start: Message | None = None
        body = bytearray()

        async def capture(message: Message) -> None:
            nonlocal start
            if message["type"] == "http.response.start":
                status = message["status"]
                content_type = dict(message.get("headers") or []).get(b"content-type", b"")
                if status >= 400 and content_type.startswith(b"application/json"):
                    start = message
                    return
                await send(message)
                return
            if start is None:
                await send(message)
                return
            body.extend(message.get("body", b""))
            if message.get("more_body"):
                return
            await _send_localized(send, start, bytes(body), language)

        await self.app(scope, receive, capture)


async def _send_localized(send: Send, start: Message, body: bytes, language: str) -> None:
    try:
        payload = json.loads(body)
    except ValueError:
        payload = None
    if isinstance(payload, dict) and "detail" in payload:
        localized = {**payload, "detail": _localize_detail(payload["detail"], language)}
        if localized != payload:
            body = json.dumps(localized, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    headers = [
        (name, value)
        for name, value in start.get("headers") or []
        if name.lower() not in {b"content-length", b"vary"}
    ]
    vary = [value for name, value in start.get("headers") or [] if name.lower() == b"vary"]
    vary_value = b", ".join([*vary, b"Accept-Language"]) if vary else b"Accept-Language"
    headers += [(b"content-length", str(len(body)).encode()), (b"vary", vary_value)]
    await send({**start, "headers": headers})
    await send({"type": "http.response.body", "body": body, "more_body": False})
