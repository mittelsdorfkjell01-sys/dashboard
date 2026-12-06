"""Build the public map's floor: the sea and its depth, resident from the start.

2026-12-06 ("das Nachladen soll komplett entfernt werden"): zooming out on
/map showed bare sand and blocky depth while tiles of a never-shown level
arrived. The floor is drawn under the tiled map and is always there:

- ``sea-v1.json``  the sea from the OpenStreetMap coastline (osmdata.de
  simplified water polygons, ODbL), SHRUNK by ``ERODE_M`` towards open water.
  Its edge therefore always lies at sea, never on land: the exact OSM water of
  the tiles fills the strip at the coast once it is there. Before that the
  strip shows the land colour — never water on land (the rule from
  2026-12-03: only OSM decides where the sea is).
- ``depth-v1.webp`` the depth tint baked from the terrarium heights
  (Mapzen/AWS open data) at tile level ``DEPTH_Z``, cut by the same shrunk
  sea, in Web Mercator, so an image source places it exactly. It is only the
  floor under the tiled depth (``depth`` in mapStyle.ts): it holds the deep
  water alone, where the tiled tint is opaque and covers it once loaded, so
  the two never tint the same place twice.

Run once when the region, the colours or the data should change, then bump
the ``-v1`` names here and in ``public-map/mapFloor.ts``:

    pip install pyshp shapely pyproj numpy pillow
    curl -O https://osmdata.openstreetmap.de/download/simplified-water-polygons-split-3857.zip
    unzip simplified-water-polygons-split-3857.zip
    python scripts/build_map_floor.py simplified-water-polygons-split-3857/simplified_water_polygons.shp
"""
from __future__ import annotations

import io
import json
import math
import re
import sys
import urllib.request
from pathlib import Path

import numpy as np
import shapefile  # pyshp
import shapely
from PIL import Image, ImageDraw
from pyproj import Transformer
from shapely.geometry import MultiPolygon, Polygon, box, mapping

OUT = Path(__file__).resolve().parents[1] / "public" / "map-floor"
# Europe with the Canaries, Iceland's south and the eastern Mediterranean;
# all spots lie inside (2026-12-06: 16.5 W – 27.8 E, 27.8 – 58.6 N).
WEST, SOUTH, EAST, NORTH = -30.0, 25.0, 45.0, 72.0
SIMPLIFY_M = 250
ERODE_M = 2000
MIN_AREA_M2 = 20e6
DEPTH_Z = 5
DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
# mapStyle.SEA_DEPTH, elevation (m) -> RGBA — but clear from -45 m on: the
# shallow ramp belongs to the tiled tint alone.
DEPTH_STOPS = [
    (-6000, (0x3B, 0x5F, 0x7B, 255)),
    (-2000, (0x4A, 0x73, 0x91, 255)),
    (-200, (0x5F, 0x8A, 0xA6, 255)),
    (-60, (0x7E, 0xA6, 0xBE, 255)),
    (-45, (0x7E, 0xA6, 0xBE, 0)),
]

to_laea = Transformer.from_crs(3857, 3035, always_xy=True)
to_lonlat = Transformer.from_crs(3035, 4326, always_xy=True)


def reproject(geom, transformer):
    return shapely.transform(geom, lambda xy: np.column_stack(transformer.transform(xy[:, 0], xy[:, 1])))


def merc(lon: float, lat: float) -> tuple[float, float]:
    x = lon * 20037508.34 / 180
    y = math.log(math.tan((90 + lat) * math.pi / 360)) * 20037508.34 / math.pi
    return x, y


def read_sea(shp: str):
    west, south = merc(WEST - 1, SOUTH - 1)
    east, north = merc(EAST + 1, NORTH + 1)
    area = box(west, south, east, north)
    parts = []
    with shapefile.Reader(shp) as reader:
        for shape in reader.iterShapes():
            x0, y0, x1, y1 = shape.bbox
            if x1 < west or x0 > east or y1 < south or y0 > north:
                continue
            geom = shapely.geometry.shape(shape.__geo_interface__)
            if not geom.is_valid:
                geom = geom.buffer(0)
            parts.append(geom.intersection(area))
    print(f"{len(parts)} water parts in the region")
    # Union first: the data is split into a grid, and shrinking each cell on
    # its own would open seams along the grid lines.
    return shapely.union_all(parts)


def polygons(geom):
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for part in getattr(geom, "geoms", []) for g in polygons(part)]


def build_sea(shp: str):
    sea = reproject(read_sea(shp), to_laea)  # metres, true to scale in Europe
    sea = sea.simplify(SIMPLIFY_M).buffer(-ERODE_M).simplify(SIMPLIFY_M)
    kept = [p for p in polygons(sea) if p.area >= MIN_AREA_M2]
    sea = MultiPolygon(kept)
    lonlat = reproject(sea, to_lonlat)
    feature = {"type": "Feature", "properties": {}, "geometry": mapping(lonlat)}
    text = json.dumps({"type": "FeatureCollection", "features": [feature]}, separators=(",", ":"))
    # ~110 m of precision, far below the erosion.
    text = re.sub(r"-?\d+\.\d{4,}", lambda m: f"{float(m.group()):.3f}", text)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "sea-v1.json").write_text(text, encoding="utf-8")
    print(f"sea-v1.json: {len(kept)} polygons, {len(text) / 1024:.0f} KB")
    return reproject(sea, Transformer.from_crs(3035, 3857, always_xy=True))


def tile_range(z: int):
    n = 2**z

    def tx(lon):
        return int((lon + 180) / 360 * n)

    def ty(lat):
        r = math.radians(lat)
        return int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)

    return tx(WEST), ty(NORTH), tx(EAST), ty(SOUTH)


def tile_lonlat(x: float, y: float, z: int) -> tuple[float, float]:
    n = 2**z
    lon = x / n * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    return lon, lat


def colour(heights: np.ndarray) -> np.ndarray:
    xs = [h for h, _ in DEPTH_STOPS]
    out = np.zeros(heights.shape + (4,), dtype=np.float32)
    for channel in range(4):
        out[..., channel] = np.interp(heights, xs, [c[channel] for _, c in DEPTH_STOPS])
    out[heights >= -45] = 0
    return out.astype(np.uint8)


def build_depth(sea_merc) -> None:
    x0, y0, x1, y1 = tile_range(DEPTH_Z)
    width, height = (x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256
    heights = np.zeros((height, width), dtype=np.float32)
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            url = DEM_URL.format(z=DEPTH_Z, x=tx, y=ty)
            with urllib.request.urlopen(url, timeout=60) as response:
                rgb = np.asarray(Image.open(io.BytesIO(response.read())).convert("RGB"), dtype=np.float32)
            h = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
            heights[(ty - y0) * 256:(ty - y0 + 1) * 256, (tx - x0) * 256:(tx - x0 + 1) * 256] = h
    rgba = colour(heights)
    # Cut by the shrunk sea: the tint never reaches a coast.
    world = 2**DEPTH_Z * 256
    half = 20037508.34

    def to_px(coords):
        return [((x + half) / (2 * half) * world - x0 * 256, (half - y) / (2 * half) * world - y0 * 256) for x, y in coords]

    mask = Image.new("L", (width, height), 0)
    draw = ImageDraw.Draw(mask)
    for poly in polygons(sea_merc):
        draw.polygon(to_px(poly.exterior.coords), fill=255)
        for hole in poly.interiors:
            draw.polygon(to_px(hole.coords), fill=0)
    alpha = np.minimum(rgba[..., 3], np.asarray(mask))
    rgba[..., 3] = alpha
    image = Image.fromarray(rgba, "RGBA")
    image.save(OUT / "depth-v1.webp", "WEBP", quality=82, method=6)
    west, north = tile_lonlat(x0, y0, DEPTH_Z)
    east, south = tile_lonlat(x1 + 1, y1 + 1, DEPTH_Z)
    size = (OUT / "depth-v1.webp").stat().st_size
    print(f"depth-v1.webp: {width}x{height}, {size / 1024:.0f} KB")
    print(f"corners (for mapFloor.ts): west {west}, north {north}, east {east}, south {south}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    build_depth(build_sea(sys.argv[1]))
