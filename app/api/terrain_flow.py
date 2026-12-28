"""Terrain response tiles for the map animation (docs/terrain-flow.md).

``GET /terrain-flow/{VERSION}/{wind|waves}/{sector}/9/{x}/{y}.png`` — precomputed
files from ``terrain_flow_dir``; locally a missing tile is computed on the
first request. Off unless ``terrain_flow_enabled``. Never read by a forecast.
"""

from __future__ import annotations

from functools import lru_cache
import os
from pathlib import Path

from fastapi import APIRouter, HTTPException, Path as PathParam
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response

from app.config import get_settings
from app.terrain_flow import SECTORS, VERSION, ZOOM
from app.terrain_flow.dem import TerrariumDem
from app.terrain_flow.tiles import PRODUCTS, ensure_tile, in_europe

router = APIRouter(prefix="/terrain-flow", tags=["map"])

_PRODUCTS = {name: name for name in PRODUCTS}
# s-maxage lets the Vercel edge keep a computed tile, so each is computed
# about once per region and not per visitor.
IMMUTABLE = "public, max-age=31536000, s-maxage=31536000, immutable"


@lru_cache(maxsize=1)
def _dem(cache_dir: str) -> TerrariumDem:
    return TerrariumDem(Path(cache_dir) / "dem")


@router.get("/" + VERSION + "/{product}/{sector}/{z}/{x}/{y}.png")
async def terrain_flow_tile(
    product: str,
    sector: int = PathParam(ge=0, lt=SECTORS),
    z: int = PathParam(),
    x: int = PathParam(ge=0),
    y: int = PathParam(ge=0),
) -> Response:
    settings = get_settings()
    # The product name comes from a fixed table, never from the URL itself.
    known = _PRODUCTS.get(product)
    if not settings.terrain_flow_enabled or known is None or z != ZOOM or not in_europe(z, x, y):
        raise HTTPException(status_code=404, detail="Not found")
    root = Path(os.path.realpath(settings.terrain_flow_dir))
    # Normalised and checked to stay inside the tile folder (CodeQL pattern).
    normalised = os.path.normpath(os.path.join(str(root), VERSION, known, str(int(sector)), str(ZOOM), str(int(x)), f"{int(y)}.png"))
    if not normalised.startswith(str(root) + os.sep):
        raise HTTPException(status_code=404, detail="Not found")
    path = Path(normalised)
    if not path.exists():
        if not settings.terrain_flow_compute_on_demand:
            raise HTTPException(status_code=404, detail="Not found")
        await run_in_threadpool(ensure_tile, root, _dem(settings.terrain_flow_dir), x, y)
    return Response(content=path.read_bytes(), media_type="image/png", headers={"Cache-Control": IMMUTABLE})
