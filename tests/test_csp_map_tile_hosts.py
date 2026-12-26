"""Every map tile host the frontend fetches must be allowed by the CSP.

MapLibre loads tiles with fetch(), which `connect-src` governs; the broad
`img-src https:` does not cover it. Mapterhorn relief tiles went live in #162
without a CSP entry and were blocked on production for a day (fixed
2026-12-22), unnoticed because local previews and e2e send no CSP header.
"""

import json
import re
from pathlib import Path

from app.security_headers import CONTENT_SECURITY_POLICY

ROOT = Path(__file__).resolve().parents[1]
TILE_SOURCES = ROOT / "frontend" / "src" / "lib" / "mapTileSources.ts"


def _connect_src(policy: str) -> list[str]:
    for directive in policy.split(";"):
        parts = directive.split()
        if parts and parts[0] == "connect-src":
            return parts[1:]
    raise AssertionError("policy has no connect-src")


def _allowed(host: str, sources: list[str]) -> bool:
    for source in sources:
        if source == "https:":
            return True
        pattern = re.escape(source.removeprefix("https://")).replace(r"\*", "[^.]+")
        if source.startswith("https://") and re.fullmatch(pattern, host):
            return True
    return False


def _vercel_policy() -> str:
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    for rule in config["headers"]:
        for header in rule["headers"]:
            if header["key"] == "Content-Security-Policy":
                return header["value"]
    raise AssertionError("vercel.json sets no Content-Security-Policy")


def _tile_hosts() -> set[str]:
    hosts = set(re.findall(r'"https://([^/"{}]+)', TILE_SOURCES.read_text(encoding="utf-8")))
    assert hosts, "no tile hosts found in mapTileSources.ts"
    return hosts


def test_vercel_csp_allows_every_map_tile_host():
    sources = _connect_src(_vercel_policy())
    missing = sorted(host for host in _tile_hosts() if not _allowed(host, sources))
    assert missing == [], f"add to connect-src in vercel.json: {missing}"


def test_api_csp_allows_every_map_tile_host():
    sources = _connect_src(CONTENT_SECURITY_POLICY)
    missing = sorted(host for host in _tile_hosts() if not _allowed(host, sources))
    assert missing == [], f"add to connect-src in app/security_headers.py: {missing}"


# The wave map fetches its field tiles straight from Neon object storage: the
# manifest's field_template is an absolute URL on the bucket host. Missing from
# connect-src, every wave tile was blocked on production (found 2026-12-25).
WEATHER_FIELD_STORAGE_HOST = "br-noisy-shape-alu26888.storage.c-3.eu-central-1.aws.neon.tech"


def test_csp_allows_weather_field_storage():
    for policy in (_vercel_policy(), CONTENT_SECURITY_POLICY):
        assert _allowed(WEATHER_FIELD_STORAGE_HOST, _connect_src(policy))
