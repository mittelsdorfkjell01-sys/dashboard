"""Every inline script in the HTML entry points must be allowed by its hash.

The CSP is `script-src 'self'`, so an inline <script> only runs when its
SHA-256 is listed. The early spot request in frontend/index.html ran
everywhere except production, where the CSP silently blocked it (found
2026-12-22): local previews and e2e send no CSP header. Vite copies the
inline script into the built app.html unchanged, so the source hash is the
served one.
"""

import base64
import hashlib
import json
import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENTRY_POINTS = [ROOT / "frontend" / "index.html", ROOT / "frontend" / "landing.html"]
DATA_TYPES = {"application/json", "application/ld+json"}


class _InlineScripts(HTMLParser):
    """Collects the raw text of every executable inline <script>."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.bodies: list[str] = []
        self._current: list[str] | None = None

    def handle_starttag(self, tag, attrs):
        if tag != "script":  # the parser lower-cases tag names
            return
        attributes = dict(attrs)
        executable = (
            "src" not in attributes
            and (attributes.get("type") or "").lower() not in DATA_TYPES
        )
        self._current = [] if executable else None

    def handle_data(self, data):
        if self._current is not None:
            self._current.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self._current is not None:
            self.bodies.append("".join(self._current))
            self._current = None


def _inline_script_hashes() -> dict[str, str]:
    hashes = {}
    for page in ENTRY_POINTS:
        parser = _InlineScripts()
        parser.feed(page.read_text(encoding="utf-8"))
        parser.close()
        for body in parser.bodies:
            digest = base64.b64encode(
                hashlib.sha256(body.encode("utf-8")).digest()
            ).decode()
            hashes[f"'sha256-{digest}'"] = page.name
    return hashes


def _script_src(policy: str) -> list[str]:
    for directive in policy.split(";"):
        parts = directive.split()
        if parts and parts[0] == "script-src":
            return parts[1:]
    raise AssertionError("policy has no script-src")


def _vercel_policy() -> str:
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    for rule in config["headers"]:
        for header in rule["headers"]:
            if header["key"] == "Content-Security-Policy":
                return header["value"]
    raise AssertionError("vercel.json sets no Content-Security-Policy")


def _caddy_policy() -> str:
    match = re.search(
        r'Content-Security-Policy "([^"]+)"',
        (ROOT / "Caddyfile").read_text(encoding="utf-8"),
    )
    assert match, "Caddyfile sets no Content-Security-Policy"
    return match.group(1)


def _missing(policy: str) -> dict[str, str]:
    allowed = set(_script_src(policy))
    return {
        digest: page
        for digest, page in _inline_script_hashes().items()
        if digest not in allowed
    }


def test_the_early_spot_request_is_an_inline_script():
    # Guards the guard: if the parser stopped finding it, the checks below
    # would pass on nothing.
    assert "index.html" in _inline_script_hashes().values()


def test_vercel_csp_allows_every_inline_script():
    assert _missing(_vercel_policy()) == {}, (
        "add these hashes to script-src in vercel.json"
    )


def test_caddy_csp_allows_every_inline_script():
    assert _missing(_caddy_policy()) == {}, (
        "add these hashes to script-src in the Caddyfile"
    )
