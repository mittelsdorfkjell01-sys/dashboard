"""Elevation for the terrain response: the same Terrarium tiles the map's
relief draws (AWS open data, mapzen/terrarium), so the animation and the
hillshade agree on where the hills are. Sea pixels carry bathymetry (< 0).

Tiles are kept on disk once fetched; a missing upstream tile (outside the
dataset) reads as sea level, never as an invented height.
"""

from __future__ import annotations

import io
import math
import os
import threading
from pathlib import Path
from typing import Callable

import httpx
import numpy as np
from PIL import Image

from app.terrain_flow import TILE_SIZE

TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def decode_terrarium(rgb: np.ndarray) -> np.ndarray:
    rgb = rgb.astype(np.float32)
    return rgb[..., 0] * 256.0 + rgb[..., 1] + rgb[..., 2] / 256.0 - 32768.0


def tile_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """(west, south, east, north) in degrees."""
    n = 2 ** z

    def lat(row: float) -> float:
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / n))))

    return x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y)


def metres_per_pixel(z: int, y: int) -> float:
    """Ground size of one pixel at the tile's middle latitude."""
    _, south, _, north = tile_bounds(z, 0, y)
    middle = math.radians((south + north) / 2)
    return 40075016.686 * math.cos(middle) / (TILE_SIZE * 2 ** z)


class TerrariumDem:
    """Fetches and caches Terrarium tiles; `fetch` is injectable for tests."""

    def __init__(self, cache_dir: str | Path, fetch: Callable[[int, int, int], bytes | None] | None = None):
        self.cache_dir = Path(cache_dir)
        self._fetch = fetch or self._http_fetch
        self._client: httpx.Client | None = None
        self._lock = threading.Lock()

    def _http_fetch(self, z: int, x: int, y: int) -> bytes | None:
        with self._lock:
            if self._client is None:
                self._client = httpx.Client(timeout=20.0, headers={"User-Agent": "terrain-flow/1"})
        response = self._client.get(TERRARIUM_URL.format(z=z, x=x, y=y))
        if response.status_code in (403, 404):
            return None
        response.raise_for_status()
        return response.content

    def tile(self, z: int, x: int, y: int) -> np.ndarray:
        n = 2 ** z
        if not 0 <= y < n:
            return np.zeros((TILE_SIZE, TILE_SIZE), dtype=np.float32)
        x %= n
        path = self.cache_dir / str(z) / str(x) / f"{y}.png"
        data: bytes | None
        if path.exists():
            data = path.read_bytes() or None
        else:
            data = self._fetch(z, x, y)
            path.parent.mkdir(parents=True, exist_ok=True)
            # An empty file remembers "no tile upstream". Neighbouring tiles
            # share their elevation, so several workers may fetch the same one:
            # each writes its own temp file, and losing the race is fine.
            tmp = path.with_name(f"{path.stem}.{os.getpid()}.{threading.get_ident()}.part")
            tmp.write_bytes(data or b"")
            try:
                os.replace(tmp, path)
            except PermissionError:
                tmp.unlink(missing_ok=True)
                if not path.exists():
                    raise
        if not data:
            return np.zeros((TILE_SIZE, TILE_SIZE), dtype=np.float32)
        with Image.open(io.BytesIO(data)) as image:
            return decode_terrarium(np.asarray(image.convert("RGB")))

    def mosaic(self, z: int, x: int, y: int, pad: int = 1) -> np.ndarray:
        """The tile with `pad` neighbours on every side, one array."""
        size = TILE_SIZE
        span = 2 * pad + 1
        out = np.zeros((span * size, span * size), dtype=np.float32)
        for row in range(span):
            for col in range(span):
                out[row * size:(row + 1) * size, col * size:(col + 1) * size] = self.tile(z, x + col - pad, y + row - pad)
        return out
