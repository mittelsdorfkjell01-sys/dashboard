"""Public API error messages exist in English as well as German.

The API writes its messages in German (the admin back office reads the same
ones). English readers get them translated in one place,
``app.public_messages``, chosen by the request's ``Accept-Language``. These
tests keep that table complete: a new German message that a visitor can see
and that has no English entry fails here instead of reaching English readers
in German.
"""

from __future__ import annotations

import ast
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.public_messages import EN, PublicMessageLocaleMiddleware, localize

ROOT = Path(__file__).resolve().parents[1]

# Modules whose messages reach the public site. The admin API stays German.
PUBLIC_SOURCES = [
    *sorted((ROOT / "app/api").glob("*.py")),
    *sorted((ROOT / "app/account").glob("*.py")),
    *sorted((ROOT / "app/community").glob("*.py")),
    ROOT / "app/auth/deps.py",
    ROOT / "app/auth/service.py",
    ROOT / "app/csrf.py",
    ROOT / "app/main.py",
    ROOT / "app/names.py",
    ROOT / "app/password_policy.py",
]
# Raised in these modules but never shown to a visitor: mail bodies and
# admin-only messages that pass through shared code.
NOT_USER_FACING = {
    "Falls du das nicht angefordert hast, ignoriere diese Nachricht.",
    "Für dein Konto wurde eine neue E-Mail-Adresse angefordert. Falls du das nicht warst, ändere bitte sofort dein Passwort.",
    "Falls noch kein Konto existierte, wurde ein Bestätigungslink versendet.",
    "Keine Berechtigung.",
}
GERMAN = set("äöüÄÖÜß")
GERMAN_WORDS = (" nicht", " ist ", " bitte", " ungültig", " gefunden", " zu ", " der ", " die ", " das ", " ein")


def _looks_german(text: str) -> bool:
    lowered = f" {text.lower()} "
    return bool(set(text) & GERMAN) or any(word in lowered for word in GERMAN_WORDS)


def _message_literals(tree: ast.AST) -> set[str]:
    """String constants passed as ``detail=``/``content`` detail or raised."""
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.keyword) and node.arg in {"detail", "message"}:
            found |= _strings(node.value)
        elif isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values):
                if isinstance(key, ast.Constant) and key.value in {"detail", "message"}:
                    found |= _strings(value)
        elif isinstance(node, ast.Raise) and isinstance(node.exc, ast.Call):
            for arg in node.exc.args[:1]:
                found |= _strings(arg)
    return found


def _strings(node: ast.AST) -> set[str]:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return {node.value.strip()}
    if isinstance(node, ast.IfExp):
        return _strings(node.body) | _strings(node.orelse)
    return set()


def test_every_public_german_message_has_an_english_version() -> None:
    missing: list[str] = []
    for path in PUBLIC_SOURCES:
        if path.name.startswith("admin"):
            continue
        for text in _message_literals(ast.parse(path.read_text(encoding="utf-8"))):
            if text and _looks_german(text) and text not in EN and text not in NOT_USER_FACING:
                missing.append(f"{path.relative_to(ROOT).as_posix()}: {text}")
    assert not missing, "Add these to app/public_messages.py EN:\n" + "\n".join(sorted(missing))


def test_english_entries_are_complete_sentences() -> None:
    for german, english in EN.items():
        assert english.strip() == english and english, german
        assert english[-1] in ".?!" and german[-1] in ".?!", german


def test_localize_only_for_english() -> None:
    assert localize("Spot nicht gefunden.", "en") == "Spot not found."
    assert localize("Spot nicht gefunden.", "de") == "Spot nicht gefunden."
    assert localize("Etwas Neues.", "en") == "Etwas Neues."


def _app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(PublicMessageLocaleMiddleware)

    @app.get("/spots/missing")
    def missing() -> None:
        raise HTTPException(status_code=404, detail="Spot nicht gefunden.")

    @app.get("/spots/structured")
    def structured() -> None:
        raise HTTPException(status_code=409, detail={"code": "x", "message": "Reise nicht gefunden."})

    @app.get("/admin/spots/missing")
    def admin_missing() -> None:
        raise HTTPException(status_code=404, detail="Spot nicht gefunden.")

    @app.get("/spots/ok")
    def ok() -> dict[str, str]:
        return {"detail": "Spot nicht gefunden."}

    return app


def test_middleware_translates_public_errors_for_english_readers() -> None:
    client = TestClient(_app())
    en = {"Accept-Language": "en"}
    response = client.get("/spots/missing", headers=en)
    assert response.status_code == 404
    assert response.json() == {"detail": "Spot not found."}
    assert "accept-language" in response.headers["vary"].lower()
    assert client.get("/spots/structured", headers=en).json()["detail"] == {"code": "x", "message": "Trip not found."}


def test_middleware_keeps_german_admin_and_success_responses() -> None:
    client = TestClient(_app())
    assert client.get("/spots/missing", headers={"Accept-Language": "de"}).json() == {"detail": "Spot nicht gefunden."}
    assert client.get("/spots/missing").json() == {"detail": "Spot nicht gefunden."}
    en = {"Accept-Language": "en-GB,en;q=0.9"}
    assert client.get("/admin/spots/missing", headers=en).json() == {"detail": "Spot nicht gefunden."}
    assert client.get("/spots/ok", headers=en).json() == {"detail": "Spot nicht gefunden."}
