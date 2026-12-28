"""Precompute the terrain response tiles for Europe (docs/terrain-flow.md).

    python scripts/build_terrain_flow.py --out data/terrain-flow --workers 8
    python scripts/build_terrain_flow.py --bbox 5.4,36.0,5.9,36.3   # a test area
    python scripts/build_terrain_flow.py --shard 3/8                 # one of 8 parallel jobs

Resumable: finished tiles are skipped. Elevation is cached under
``<out>/dem``. The output tree is what ``/terrain-flow/…`` serves and what an
object store (R2) would hold one-to-one.
"""

from __future__ import annotations

import argparse
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.terrain_flow import SECTORS, ZOOM  # noqa: E402
from app.terrain_flow.dem import TerrariumDem, tile_bounds  # noqa: E402
from app.terrain_flow.tiles import ensure_tile, europe_tiles, tile_path  # noqa: E402


def _work(root: str, x: int, y: int) -> tuple[int, int]:
    ensure_tile(Path(root), TerrariumDem(Path(root) / "dem"), x, y)
    return x, y


def _in_bbox(x: int, y: int, bbox: tuple[float, float, float, float]) -> bool:
    west, south, east, north = tile_bounds(ZOOM, x, y)
    bw, bs, be, bn = bbox
    return east > bw and west < be and north > bs and south < bn


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default="data/terrain-flow")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--bbox", help="west,south,east,north (default: all of Europe)")
    parser.add_argument("--shard", help="i/n: only the i-th of n contiguous slices (0-based), for parallel jobs")
    args = parser.parse_args()

    tiles = europe_tiles()
    if args.bbox:
        bbox = tuple(float(v) for v in args.bbox.split(","))
        tiles = [t for t in tiles if _in_bbox(*t, bbox)]  # type: ignore[arg-type]
    if args.shard:
        index, count = (int(v) for v in args.shard.split("/"))
        # Contiguous slices: neighbouring tiles share elevation, so a slice reuses its DEM cache.
        size = -(-len(tiles) // count)
        tiles = tiles[index * size:(index + 1) * size]
    root = Path(args.out)
    todo = [t for t in tiles if not tile_path(root, "waves", SECTORS - 1, *t).exists()]
    print(f"{len(tiles)} tiles, {len(todo)} to compute", flush=True)
    started, done = time.time(), 0
    with ProcessPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = [pool.submit(_work, str(root), x, y) for x, y in todo]
        for future in as_completed(futures):
            future.result()
            done += 1
            if done % 50 == 0 or done == len(todo):
                rate = done / max(1e-6, time.time() - started)
                print(f"{done}/{len(todo)}  {rate:.1f} tiles/s  ~{(len(todo) - done) / max(rate, 1e-6) / 60:.0f} min left", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
