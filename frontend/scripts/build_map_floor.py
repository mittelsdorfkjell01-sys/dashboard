"""Build the maps' floor: the sea, resident from the start.

2026-12-21 ("Höhen und Tiefen sollen beim Rauszoomen schon geladen sein"):
zooming out showed bare land where the sea belongs and the depth tint came in
rectangle by rectangle. Warming the tiles was not enough — they came from
the cache, but MapLibre still had to unpack the heavy coarse tiles first. The
floor is drawn under the tiled map, worldwide, and is always there:

- ``sea.json`` the sea from the OpenStreetMap coastline (osmdata.de
  simplified water polygons, ODbL), SHRUNK by ``ERODE_M`` towards open
  water. Its edge therefore always lies at sea, never on land: the exact OSM
  water of the tiles fills the strip at the coast once it is there (the rule
  from 2026-12-03: only OSM decides where the sea is). A GeoJSON source: in
  memory from the first frame, at every zoom.

Until 2026-12-28 the floor also held the Gelände map's depth tint
(``depth-*``) and its overview (``overview-*``); both went with Gelände.

Run once when the data should change, then bump ``VERSION``
here and in ``src/lib/mapFloor.ts``:

    pip install pyshp shapely numpy
    curl -O https://osmdata.openstreetmap.de/download/simplified-water-polygons-split-3857.zip
    unzip simplified-water-polygons-split-3857.zip
    python scripts/build_map_floor.py simplified-water-polygons-split-3857/simplified_water_polygons.shp
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
import shapefile  # pyshp
import shapely
from shapely.geometry import MultiPolygon, Polygon, box, mapping

VERSION = "v2"
OUT = Path(__file__).resolve().parents[1] / "public" / "map-floor" / VERSION
HALF = 20037508.342789244  # Web Mercator half circumference (m)
MAX_LAT = 85.0511
BAND_DEG = 5.0
# True metres; in Web Mercator they grow by 1 / cos(latitude).
ERODE_M = 3000
SIMPLIFY_M = 800
MIN_AREA_KM2 = 60

def merc_y(lat: float) -> float:
    return math.log(math.tan((90 + lat) * math.pi / 360)) * HALF / math.pi


def lat_of(y: float) -> float:
    return math.degrees(math.atan(math.sinh(y / HALF * math.pi)))


def polygons(geom):
    if isinstance(geom, Polygon):
        return [geom] if not geom.is_empty else []
    return [p for part in getattr(geom, "geoms", []) for p in polygons(part)]


def build_sea(shp: str) -> list[Polygon]:
    """The shrunk sea in Web Mercator metres, band by band of latitude so the
    erosion is ERODE_M true metres everywhere."""
    with shapefile.Reader(shp) as reader:
        shapes = [(shape.bbox, shapely.geometry.shape(shape.__geo_interface__)) for shape in reader.iterShapes()]
    print(f"{len(shapes)} water cells")
    kept: list[Polygon] = []
    lat = -MAX_LAT
    while lat < MAX_LAT:
        top = min(lat + BAND_DEG, MAX_LAT)
        poleward = max(abs(lat), abs(top))
        scale = 1 / math.cos(math.radians(poleward))
        erode, simplify = ERODE_M * scale, SIMPLIFY_M / math.cos(math.radians((lat + top) / 2))
        y0, y1 = merc_y(lat), merc_y(top)
        margin = erode * 2
        area = box(-HALF - margin, y0 - margin, HALF + margin, y1 + margin)
        cells = []
        for (bx0, by0, bx1, by1), geom in shapes:
            if by1 < area.bounds[1] or by0 > area.bounds[3]:
                continue
            if not geom.is_valid:
                geom = geom.buffer(0)
            cells.append(geom.intersection(area))
        if cells:
            # Union first: the data is split into a grid, and shrinking each
            # cell on its own would open seams along the grid lines.
            sea = shapely.union_all(cells).simplify(simplify).buffer(-erode).simplify(simplify)
            sea = sea.intersection(box(-HALF, y0, HALF, y1))
            mid_cos = math.cos(math.radians((lat + top) / 2))
            band = [p for p in polygons(sea) if p.area * mid_cos**2 / 1e6 >= MIN_AREA_KM2]
            kept.extend(band)
            print(f"{lat:6.1f}..{top:5.1f}: {len(cells)} cells -> {len(band)} polygons")
        lat = top
    return kept


def write_sea(sea: list[Polygon]) -> None:
    def to_lonlat(xy: np.ndarray) -> np.ndarray:
        lon = xy[:, 0] / HALF * 180
        lat = np.degrees(np.arctan(np.sinh(xy[:, 1] / HALF * np.pi)))
        # ~1 km: far below the erosion, so rounding never reaches a coast.
        return np.round(np.column_stack([lon, lat]), 2)

    lonlat = [shapely.transform(p, to_lonlat) for p in sea]
    lonlat = [p for p in lonlat if p.is_valid and not p.is_empty] + [p.buffer(0) for p in lonlat if not p.is_valid]
    geometry = mapping(MultiPolygon([q for p in lonlat for q in polygons(p)]))
    text = json.dumps({"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {}, "geometry": geometry}]}, separators=(",", ":"))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "sea.json").write_text(text, encoding="utf-8")
    print(f"sea.json: {len(lonlat)} polygons, {len(text) / 1024:.0f} KB")


if __name__ == "__main__":
    if len(sys.argv) == 2:
        write_sea(build_sea(sys.argv[1]))
    else:
        sys.exit(__doc__)
