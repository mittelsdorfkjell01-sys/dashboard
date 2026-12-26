"""Build the maps' floor: the sea and its depth, resident from the start.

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
- ``depth-{dark,light}/{z}/{x}/{y}.webp`` the deep water of the depth tint,
  baked from the terrarium heights (Mapzen/AWS open data) in the two themes'
  colours, levels 0 to ``DEPTH_MAXZOOM``, cut by the same shrunk sea. A
  raster source that stops at that level: zoomed in, MapLibre keeps the one
  coarse tile under the view, which already covers the whole way out. It
  holds the deep water alone (clear from -100 m), where the tiled tint is
  opaque and covers it once loaded, so the two never tint a place twice. It
  is drawn only while the tiled tint is at full strength (below zoom 7).
- ``overview-{dark,light}/{z}/{x}/{y}.webp`` (2026-12-24, "die Karte soll
  so fertig geladen sein wie ganz rausgezoomt"): the WHOLE depth tint, from
  -20 m as the tiled one, levels 0 to ``OVERVIEW_MAXZOOM``. The overview
  draws this alone, the tiled tint only joins from zoom 5 (mapFloor.ts), so
  opening the map no longer waits on dozens of slow S3 tiles for its depths.

Run once when the colours or the data should change, then bump ``VERSION``
here and in ``src/lib/mapFloor.ts``:

    pip install pyshp shapely numpy pillow
    curl -O https://osmdata.openstreetmap.de/download/simplified-water-polygons-split-3857.zip
    unzip simplified-water-polygons-split-3857.zip
    python scripts/build_map_floor.py simplified-water-polygons-split-3857/simplified_water_polygons.shp

Only the depth tiles again (colours changed), from the sea.json already built:

    python scripts/build_map_floor.py --depth-only

Only the overview depth, from the sea.json already built:

    python scripts/build_map_floor.py --overview-only
"""
from __future__ import annotations

import io
import json
import math
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import shapefile  # pyshp
import shapely
from PIL import Image, ImageDraw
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
DEPTH_MAXZOOM = 4
DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
# SEA_DEPTH (lib/mapLook.ts),
# elevation (m) -> RGB, keep in step. Clear from -100 m on: the tiled tint is
# opaque only below -60 m, and a coarse floor pixel must never reach shallower
# water, where it would show through (2026-12-21, blotches on the North Sea).
# v2 (2026-12-25): the Gelände map's sea, a clear blue that deepens in small
# steps; the map theme (light/dark) is the map's own since then, not the site's.
THEMES = {
    "dark": [(-6000, "#3A6189"), (-2000, "#3E6991"), (-200, "#436F98"), (-60, "#48759F")],
    "light": [(-6000, "#5F9DD3"), (-2000, "#6EAADE"), (-200, "#7DB7E6"), (-60, "#8DC4EE")],
}
OPAQUE_BELOW, CLEAR_ABOVE = -150, -100
# The whole tint, exactly the tiled one: opaque from -60 m, clear at -20 m.
OVERVIEW_MAXZOOM = 5
OVERVIEW = {
    "dark": [(-6000, "#3A6189"), (-2000, "#3E6991"), (-200, "#436F98"), (-60, "#48759F"), (-20, "#4D7BA5")],
    "light": [(-6000, "#5F9DD3"), (-2000, "#6EAADE"), (-200, "#7DB7E6"), (-60, "#8DC4EE"), (-20, "#9DD0F5")],
}
OVERVIEW_OPAQUE_BELOW, OVERVIEW_CLEAR_ABOVE = -60, -20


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


def heights_mosaic(z: int) -> np.ndarray:
    n = 2**z
    heights = np.zeros((n * 256, n * 256), dtype=np.float32)

    def fetch(tile: tuple[int, int]) -> None:
        tx, ty = tile
        for attempt in range(4):
            try:
                with urllib.request.urlopen(DEM_URL.format(z=z, x=tx, y=ty), timeout=60) as response:
                    rgb = np.asarray(Image.open(io.BytesIO(response.read())).convert("RGB"), dtype=np.float32)
                break
            except OSError:
                if attempt == 3:
                    raise
        heights[ty * 256:(ty + 1) * 256, tx * 256:(tx + 1) * 256] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768

    with ThreadPoolExecutor(max_workers=16) as pool:
        list(pool.map(fetch, [(tx, ty) for ty in range(n) for tx in range(n)]))
    return heights


def colour(heights: np.ndarray, stops, opaque_below: float = OPAQUE_BELOW, clear_above: float = CLEAR_ABOVE) -> np.ndarray:
    xs = [h for h, _ in stops]
    rgb = [tuple(int(c[i:i + 2], 16) for i in (1, 3, 5)) for _, c in stops]
    out = np.zeros(heights.shape + (4,), dtype=np.float32)
    for channel in range(3):
        out[..., channel] = np.interp(heights, xs, [c[channel] for c in rgb])
    out[..., 3] = np.interp(heights, [opaque_below, clear_above], [255, 0])
    return out


def sea_mask(sea: list[Polygon], size: int) -> np.ndarray:
    def to_px(coords):
        return [((x + HALF) / (2 * HALF) * size, (HALF - y) / (2 * HALF) * size) for x, y in coords]

    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    for poly in sea:
        draw.polygon(to_px(poly.exterior.coords), fill=255)
        for hole in poly.interiors:
            draw.polygon(to_px(hole.coords), fill=0)
    return np.asarray(mask, dtype=np.float32)


def write_tint(sea: list[Polygon], folder: str, maxzoom: int, themes, opaque_below: float, clear_above: float) -> None:
    heights = heights_mosaic(maxzoom)
    mask = sea_mask(sea, heights.shape[0])
    total = 0
    for theme, stops in themes.items():
        rgba = colour(heights, stops, opaque_below, clear_above)
        # Cut by the shrunk sea: the tint never reaches a coast.
        rgba[..., 3] = np.minimum(rgba[..., 3], mask)
        image = Image.fromarray(rgba.astype(np.uint8), "RGBA")
        del rgba
        for z in range(maxzoom, -1, -1):
            n = 2**z
            level = image.resize((n * 256, n * 256), Image.Resampling.BOX) if z < maxzoom else image

            def save(tile_xy: tuple[int, int], level=level, z=z) -> int:
                tx, ty = tile_xy
                tile = level.crop((tx * 256, ty * 256, (tx + 1) * 256, (ty + 1) * 256))
                path = OUT / f"{folder}-{theme}" / str(z) / str(tx) / f"{ty}.webp"
                path.parent.mkdir(parents=True, exist_ok=True)
                tile.save(path, "WEBP", quality=80, method=4)
                return path.stat().st_size

            with ThreadPoolExecutor(max_workers=8) as pool:
                total += sum(pool.map(save, [(tx, ty) for ty in range(n) for tx in range(n)]))
    print(f"{folder} tiles: {total / 1024:.0f} KB for both themes, levels 0-{maxzoom}")


def write_depth(sea: list[Polygon]) -> None:
    write_tint(sea, "depth", DEPTH_MAXZOOM, THEMES, OPAQUE_BELOW, CLEAR_ABOVE)


def write_overview(sea: list[Polygon]) -> None:
    write_tint(sea, "overview", OVERVIEW_MAXZOOM, OVERVIEW, OVERVIEW_OPAQUE_BELOW, OVERVIEW_CLEAR_ABOVE)


def read_sea() -> list[Polygon]:
    """The shrunk sea back from sea.json, for a depth-only build."""
    def to_merc(xy: np.ndarray) -> np.ndarray:
        x = xy[:, 0] / 180 * HALF
        y = np.log(np.tan((90 + xy[:, 1]) * np.pi / 360)) * HALF / np.pi
        return np.column_stack([x, y])

    data = json.loads((OUT / "sea.json").read_text(encoding="utf-8"))
    return [shapely.transform(p, to_merc) for f in data["features"] for p in polygons(shapely.geometry.shape(f["geometry"]))]


if __name__ == "__main__":
    if len(sys.argv) == 2 and sys.argv[1] == "--depth-only":
        write_depth(read_sea())
    elif len(sys.argv) == 2 and sys.argv[1] == "--overview-only":
        write_overview(read_sea())
    elif len(sys.argv) == 2:
        shrunk = build_sea(sys.argv[1])
        write_sea(shrunk)
        write_depth(shrunk)
        write_overview(shrunk)
    else:
        sys.exit(__doc__)
