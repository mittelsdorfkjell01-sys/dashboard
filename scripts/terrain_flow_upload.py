"""Upload the precomputed terrain response tiles to R2 (docs/terrain-flow.md).

Usage: python -m scripts.terrain_flow_upload <dir>

Puts ``<dir>/<VERSION>/…/*.png`` at ``terrain-flow/<VERSION>/…`` in the
forecast bucket; the page reads them through the ``/terrain-flow`` rewrite.
Neutral tiles (open sea, flat land: the 1×1 "no correction" PNG) are NOT
uploaded: the map reads a missing tile as neutral, and they are about 70 % of
all files. A version is never overwritten in place: a new model is a new
VERSION (app/terrain_flow), and the client asks for the one it reads.
"""

from __future__ import annotations

import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.terrain_flow import VERSION  # noqa: E402
from app.terrain_flow.tiles import NEUTRAL_WAVES_PNG, NEUTRAL_WIND_PNG  # noqa: E402
from scripts.depth_tiles_upload import r2_client  # noqa: E402

NEUTRAL = {NEUTRAL_WIND_PNG, NEUTRAL_WAVES_PNG}


def tiles_to_upload(root: Path) -> list[tuple[Path, str]]:
    """(file, bucket key) of every non-neutral tile under ``root/VERSION``."""
    base = root / VERSION
    out = []
    for path in sorted(base.rglob("*.png")):
        if path.stat().st_size < 200 and path.read_bytes() in NEUTRAL:
            continue
        out.append((path, f"terrain-flow/{path.relative_to(root).as_posix()}"))
    return out


def main(argv: list[str]) -> int:
    root = Path(argv[0])
    todo = tiles_to_upload(root)
    client = r2_client()
    bucket = os.environ["FORECAST_R2_BUCKET"]
    print(f"{len(todo)} tiles to upload", flush=True)

    def put(item: tuple[Path, str]) -> int:
        path, key = item
        body = path.read_bytes()
        client.put_object(
            Bucket=bucket, Key=key, Body=body, ContentType="image/png",
            CacheControl="public, max-age=31536000, immutable",
        )
        return len(body)

    sent = 0
    with ThreadPoolExecutor(max_workers=32) as pool:
        for done, size in enumerate(pool.map(put, todo), start=1):
            sent += size
            if done % 2000 == 0 or done == len(todo):
                print(f"{done}/{len(todo)}  {sent / 1e6:.0f} MB", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
