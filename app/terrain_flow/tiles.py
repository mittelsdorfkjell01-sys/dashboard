"""Response tiles: computing one map tile and encoding it as PNGs.

Per tile and sector two files (docs/terrain-flow.md):

* ``wind``  RGB — R speed factor ``1 + (R-128)/254``, G turning
  ``(G-128)/127 × 45°`` (clockwise +), B turbulence ``(B & 127)/127`` with
  bit 128 set over the sea (tf2, 2026-12-27; tf1 was ``B/255``).
* ``waves`` grey — exposure ``L/255``.

A tile where nothing changes (open sea, flat land) is written as a 1×1
neutral PNG, which the map reads as "no correction here".
"""

from __future__ import annotations

import io
import os
import threading
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

from app.terrain_flow import EUROPE_BOUNDS, SECTORS, TILE_SIZE, VERSION, ZOOM
from app.terrain_flow.dem import TerrariumDem, metres_per_pixel, tile_bounds
from app.terrain_flow.model import TURN_MAX_DEG, terrain_response

PRODUCTS = ("wind", "waves")
TURN_SCALE_DEG = 45.0


def encode_wind(speed: np.ndarray, turn_deg: np.ndarray, turbulence: np.ndarray, water: np.ndarray | None = None) -> np.ndarray:
    r = np.clip(np.rint(128 + (speed - 1.0) * 254), 0, 255)
    g = np.clip(np.rint(128 + np.clip(turn_deg, -TURN_MAX_DEG, TURN_MAX_DEG) / TURN_SCALE_DEG * 127), 1, 255)
    b = np.clip(np.rint(turbulence * 127), 0, 127)
    # The sea bit only matters where something moves: a calm sea pixel stays neutral.
    if water is not None:
        b = b + np.where(water & (b > 0), 128, 0)
    return np.stack([r, g, b], axis=-1).astype(np.uint8)


def encode_waves(exposure: np.ndarray) -> np.ndarray:
    return np.clip(np.rint(exposure * 255), 0, 255).astype(np.uint8)


def _png(array: np.ndarray) -> bytes:
    buffer = io.BytesIO()
    Image.fromarray(array).save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


NEUTRAL_WIND_PNG = _png(np.array([[[128, 128, 0]]], dtype=np.uint8))
NEUTRAL_WAVES_PNG = _png(np.array([[255]], dtype=np.uint8))


def in_europe(z: int, x: int, y: int) -> bool:
    west, south, east, north = tile_bounds(z, x, y)
    bw, bs, be, bn = EUROPE_BOUNDS
    return z == ZOOM and east > bw and west < be and north > bs and south < bn


def europe_tiles() -> list[tuple[int, int]]:
    """Every (x, y) at ZOOM that touches EUROPE_BOUNDS."""
    n = 2 ** ZOOM
    return [(x, y) for y in range(n) for x in range(n) if in_europe(ZOOM, x, y)]


@dataclass(frozen=True)
class TileFiles:
    wind: list[bytes]
    waves: list[bytes]


def compute_tile(dem: TerrariumDem, x: int, y: int) -> TileFiles:
    mosaic = dem.mosaic(ZOOM, x, y, pad=1)
    centre = (slice(TILE_SIZE, 2 * TILE_SIZE), slice(TILE_SIZE, 2 * TILE_SIZE))
    # Flat and dry, or open sea far from land: nothing to correct, skip the FFT.
    tile = mosaic[centre]
    if float(mosaic.max()) <= 0.0 or (float(np.ptp(mosaic)) < 5.0 and float(tile.min()) > 0.0):
        return TileFiles(wind=[NEUTRAL_WIND_PNG] * SECTORS, waves=[NEUTRAL_WAVES_PNG] * SECTORS)
    responses = terrain_response(mosaic, metres_per_pixel(ZOOM, y), crop=centre)
    wind, waves = [], []
    for sector in responses:
        rgb = encode_wind(sector.speed, sector.turn_deg, sector.turbulence, sector.water)
        wind.append(NEUTRAL_WIND_PNG if np.all(rgb == (128, 128, 0)) else _png(rgb))
        grey = encode_waves(sector.waves)
        waves.append(NEUTRAL_WAVES_PNG if np.all(grey == 255) else _png(grey))
    return TileFiles(wind=wind, waves=waves)


def tile_path(root: Path, product: str, sector: int, x: int, y: int) -> Path:
    return root / VERSION / product / str(sector) / str(ZOOM) / str(x) / f"{y}.png"


def write_tile(root: Path, x: int, y: int, files: TileFiles) -> None:
    for product, blobs in (("wind", files.wind), ("waves", files.waves)):
        for sector, blob in enumerate(blobs):
            path = tile_path(root, product, sector, x, y)
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_name(f"{path.stem}.{os.getpid()}.part")
            tmp.write_bytes(blob)
            os.replace(tmp, path)


_locks: dict[tuple[int, int], threading.Lock] = {}
_locks_guard = threading.Lock()


def ensure_tile(root: Path, dem: TerrariumDem, x: int, y: int) -> None:
    """Computes and stores a tile once, even under concurrent requests."""
    if tile_path(root, "waves", SECTORS - 1, x, y).exists():
        return
    with _locks_guard:
        lock = _locks.setdefault((x, y), threading.Lock())
    with lock:
        if tile_path(root, "waves", SECTORS - 1, x, y).exists():
            return
        write_tile(root, x, y, compute_tile(dem, x, y))
