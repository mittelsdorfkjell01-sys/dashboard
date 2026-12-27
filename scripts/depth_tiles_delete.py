"""Delete an old version of the depth tiles from R2 (docs/ocean-depth.md).

Usage: python -m scripts.depth_tiles_delete <version>

Removes every object under ``depth/<version>/`` in the forecast bucket.
Refuses the version the frontend reads (``/map-depth/<version>`` in
frontend/src/lib/mapTileSources.ts), so the live map never loses its tiles.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

SOURCES = Path(__file__).resolve().parent.parent / "frontend" / "src" / "lib" / "mapTileSources.ts"


def live_version() -> str:
    match = re.search(r'"/map-depth/(v\d+)"', SOURCES.read_text(encoding="utf-8"))
    if not match:
        raise SystemExit(f"no /map-depth version found in {SOURCES}")
    return match.group(1)


def main(argv: list[str]) -> int:
    from scripts.depth_tiles_upload import r2_client

    (version,) = argv
    if not re.fullmatch(r"v\d+", version):
        raise SystemExit(f"not a version: {version!r}")
    if version == live_version():
        raise SystemExit(f"{version} is the version the site reads; point the frontend elsewhere first")
    client, bucket = r2_client(), os.environ["FORECAST_R2_BUCKET"]
    prefix = f"depth/{version}/"
    keys = [item["Key"] for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix)
            for item in page.get("Contents", [])]
    if not keys:
        print(f"{prefix}: nothing there", flush=True)
        return 0
    for start in range(0, len(keys), 1000):
        client.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": key} for key in keys[start:start + 1000]], "Quiet": True})
    left = client.list_objects_v2(Bucket=bucket, Prefix=prefix).get("KeyCount", 0)
    print(f"{prefix}: deleted {len(keys)} objects ({', '.join(k.rsplit('/', 1)[1] for k in keys)}), {left} left", flush=True)
    return 1 if left else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
