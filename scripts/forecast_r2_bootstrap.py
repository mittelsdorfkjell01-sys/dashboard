"""Prepare and verify the Cloudflare R2 bucket behind surfwinddata.com/forecast-files.

Run once after creating the bucket (docs/ops/forecast-r2.md), with the same
variables the forecast workflow uses:

    FORECAST_R2_BUCKET, FORECAST_R2_ENDPOINT,
    FORECAST_R2_ACCESS_KEY_ID, FORECAST_R2_SECRET_ACCESS_KEY

It writes a probe file, reads it back through the public bucket URL and, once
the vercel.json rewrite is deployed, through the site, then deletes it again.
Exit code 0 means the site can switch VITE_FORECAST_R2_ENABLED on. The site
reads same-origin, so the bucket needs no CORS rule.

    python -m scripts.forecast_r2_bootstrap https://pub-<id>.r2.dev
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request

SITE = "https://surfwinddata.com/forecast-files"
PROBE_KEY = "v1/_bootstrap-probe.json"


def _read(url: str) -> dict | None:
    request = urllib.request.Request(url, headers={"User-Agent": "surfwinddata-r2-bootstrap"})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.loads(response.read())
    except (urllib.error.URLError, ValueError):
        return None


def main(argv: list[str]) -> int:
    from app.forecast.r2_summary import _client

    bucket = os.environ.get("FORECAST_R2_BUCKET", "").strip()
    if not bucket or len(argv) != 1 or not argv[0].startswith("https://"):
        print("usage: FORECAST_R2_*=... python -m scripts.forecast_r2_bootstrap https://pub-<id>.r2.dev")
        return 1
    public = argv[0].rstrip("/")
    client = _client()
    marker = str(time.time())
    client.put_object(
        Bucket=bucket, Key=PROBE_KEY, ContentType="application/json",
        CacheControl="no-store", Body=json.dumps({"probe": marker}).encode(),
    )
    try:
        direct = _read(f"{public}/{PROBE_KEY}?t={marker}")
        site = _read(f"{SITE}/{PROBE_KEY}?t={marker}")
    finally:
        client.delete_object(Bucket=bucket, Key=PROBE_KEY)
    ok_direct = (direct or {}).get("probe") == marker
    ok_site = (site or {}).get("probe") == marker
    print(f"write + public bucket URL: {'OK' if ok_direct else 'FAILED (public access on?)'}")
    print(f"site rewrite {SITE}: {'OK' if ok_site else 'not yet (vercel.json rewrite deployed?)'}")
    return 0 if ok_direct and ok_site else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
