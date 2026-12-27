"""Build the sea floor of Europe for the maps' Meeresboden and Wassertiefen (2026-12-26).

Two PMTiles files, served from the R2 bucket behind ``/map-depth`` (vercel.json):

- ``seafloor.pmtiles``: terrarium heights, 512 px lossless WebP, zoom 5 to 10.
  The sea comes from the EMODnet Bathymetry DTM (CC BY 4.0, ~115 m grid).
  It is smoothed first (gaussian 1.6 grid cells), then sampled cubically,
  so the grid never shows as steps ("nicht so pixelig").
  The land comes from Mapterhorn, the same relief the maps already draw.
  A sea pixel without EMODnet data stays 0: the map shows its ordinary water there.
- ``lines.pmtiles``: depth lines as vector tiles (layer ``depth``,
  properties ``d`` in metres and ``major``), zoom 5 to 9, rounded (Chaikin);
  the map overzooms them.

Open sea is built to zoom 7 only. From 8 to 10 only tiles reaching the shelf
(shallower than ``SHELF`` m) or the coast are built. Deeper than that the map
upsamples the zoom-7 heights itself (lib/seafloorProtocol.ts); the lines of
those tiles are drawn here from the zoom-7 heights.

Coverage is Europe only (owner's pick 2026-12-26): ``EUROPE`` below. Keep it
in step with ``SEAFLOOR_BOUNDS`` in src/lib/mapTileSources.ts.

    pip install numpy scipy pillow rasterio contourpy shapely mapbox-vector-tile pmtiles
    python frontend/scripts/build_depth_tiles.py out/            # all of Europe
    python frontend/scripts/build_depth_tiles.py out/ --bbox -9.5 39.4 -8.9 39.8   # a test area

The workflow .github/workflows/depth-tiles.yml runs it and uploads both files.
After a rebuild with other data or colours, bump ``SEAFLOOR_VERSION`` in mapTileSources.ts.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import gzip
import io
import json
import math
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates, spline_filter

EUROPE = (-32.0, 27.0, 43.0, 72.0)  # west, south, east, north
MIN_ZOOM, OPEN_MAXZOOM, MAXZOOM = 2, 7, 10  # 2-6 derived from children: the /map start view (z 4.4) asks z 3
LINES_MAXZOOM = 9  # 512 px at zoom 9 = ~110 m, the EMODnet grid; the map overzooms the lines
SHELF = -300.0
SIZE = 512
EMOD_RES = 1 / 960  # degrees per EMODnet cell (1/16 arc minute)
WCS = ("https://ows.emodnet-bathymetry.eu/wcs?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage"
       "&COVERAGEID=emodnet__mean&FORMAT=image/tiff&SUBSET=Lat({s},{n})&SUBSET=Long({w},{e}){scale}")
RELIEF = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp"
VECTOR_TILEJSON = "https://tiles.openfreemap.org/planet"
UA = {"User-Agent": "surfwinddata-depth-build/1"}

# Depth lines per zoom (m). Major lines are drawn stronger and carry the label at every zoom.
LEVELS = {
    5: [200, 1000, 2000, 3000, 4000], 6: [200, 1000, 2000, 3000, 4000],
    7: [100, 200, 500, 1000, 2000, 3000, 4000],
    8: [10, 20, 50, 100, 200, 500, 1000, 2000, 3000],
    9: [2, 5, 10, 20, 30, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000],
}
MAJOR = {10, 50, 100, 500, 1000, 2000}
EXTENT = 4096


# --- tiles ---------------------------------------------------------------------------

def lon_of(x: float, z: int) -> float:
    return x / 2 ** z * 360 - 180


def lat_of(y: float, z: int) -> float:
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** z))))


def tiles_in(bbox, z):
    w, s, e, n = bbox
    def xy(lon, lat):
        x = (lon + 180) / 360 * 2 ** z
        y = (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * 2 ** z
        return int(x), int(y)
    x0, y0 = xy(w, n)
    x1, y1 = xy(e - 1e-9, s + 1e-9)
    return [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]


def get(url: str, tries: int = 5, valid=None, retry_404: bool = False) -> bytes | None:
    """Fetch url, retrying hiccups; with valid, a 200 whose body fails it (a service error page) is retried too.
    A 404 means "no tile" (None) - unless retry_404, for a service whose 404 is sometimes a hiccup: then
    None after three 404s (EMODnet answers 404 for good just past its east edge, 43 deg E)."""
    last = b""
    missing = 0
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                body = r.read()
            if valid is None or valid(body):
                return body
            last = body
        except urllib.error.HTTPError as error:
            if error.code == 404 and not retry_404:
                return None
            if error.code == 404:
                missing += 1
                if missing >= 3:
                    return None
        except Exception:  # noqa: BLE001 - network hiccup, retried
            pass
        time.sleep(min(60, 3 * 2 ** attempt))
    raise RuntimeError(f"failed: {url}\n{last[:300]!r}")


def is_tiff(body: bytes) -> bool:
    return body[:4] in (b"II*\x00", b"MM\x00*")


def decode_terrarium(img: Image.Image) -> np.ndarray:
    a = np.asarray(img.convert("RGB")).astype(np.float32)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def encode_terrarium(h: np.ndarray) -> bytes:
    v = np.clip(h.astype(np.float64) + 32768, 0, 65535.99)
    r = np.floor(v / 256)
    g = np.floor(v - r * 256)
    b = np.floor((v - r * 256 - g) * 256)
    out = io.BytesIO()
    Image.fromarray(np.dstack([r, g, b]).astype(np.uint8), "RGB").save(out, "WEBP", lossless=True, quality=100, method=4)
    return out.getvalue()


# --- one height tile -------------------------------------------------------------------

def sea_heights(z: int, x: int, y: int) -> np.ndarray:
    """EMODnet depths at the tile's pixel centres, smoothed; land and missing data as NaN."""
    import rasterio
    w, e = lon_of(x, z), lon_of(x + 1, z)
    n, s = lat_of(y, z), lat_of(y + 1, z)
    deg_px = (e - w) / SIZE
    res = max(EMOD_RES, deg_px)
    pad = 12 * res
    w0, e0 = max(-180, w - pad), min(180, e + pad)
    s0, n0 = max(-85, s - pad), min(85, n + pad)
    scale = ""
    if res > EMOD_RES * 1.05:
        scale = f"&SCALESIZE=i({math.ceil((e0 - w0) / res)}),j({math.ceil((n0 - s0) / res)})"
    data = get(WCS.format(s=f"{s0:.6f}", n=f"{n0:.6f}", w=f"{w0:.6f}", e=f"{e0:.6f}", scale=scale), tries=8, valid=is_tiff, retry_404=True)
    if data is None:
        print(f"warning: EMODnet 404 for {z}/{x}/{y}, tile has no depths", file=sys.stderr, flush=True)
        return np.full((SIZE, SIZE), np.nan, dtype=np.float32)
    with rasterio.MemoryFile(data) as mem, mem.open() as src:
        grid = src.read(1).astype(np.float64)
        t = src.transform
        nodata = src.nodata
    missing = ~np.isfinite(grid) | (grid < -12000)
    if nodata is not None:
        missing |= grid == nodata
    if missing.all():
        return np.full((SIZE, SIZE), np.nan, dtype=np.float32)
    land = grid > 0
    work = np.where(missing | land, 2.0, grid)  # land and gaps sit just above the sea for the smoothing
    work = gaussian_filter(work, 1.6 if res <= EMOD_RES * 1.05 else 1.0)
    coeffs = spline_filter(work, order=3)
    i = (np.arange(SIZE) + 0.5) / SIZE
    lon = w + i * (e - w)
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (y + i) / 2 ** z))))
    lon_g, lat_g = np.meshgrid(lon, lat)
    col = (lon_g - t.c) / t.a - 0.5
    row = (lat_g - t.f) / t.e - 0.5
    sea = map_coordinates(coeffs, [row, col], order=3, mode="nearest", prefilter=False)
    gap = map_coordinates(missing.astype(np.float32), [row, col], order=0, mode="nearest") > 0.5
    sea = np.where(gap, np.nan, sea)
    return sea.astype(np.float32)


def land_heights(z: int, x: int, y: int) -> np.ndarray:
    raw = get(RELIEF.format(z=z, x=x, y=y))
    land = decode_terrarium(Image.open(io.BytesIO(raw))) if raw else np.zeros((SIZE, SIZE), np.float32)
    if land.shape != (SIZE, SIZE):
        land = np.asarray(Image.fromarray(land).resize((SIZE, SIZE), Image.BILINEAR))
    return land


_vector_tiles: str | None = None


def water_mask(z: int, x: int, y: int) -> np.ndarray:
    """Where the map itself draws water (OpenFreeMap, the map's own tiles): True.

    Land below sea level (polders behind dikes, -5 m in Mapterhorn and often
    below 0 in EMODnet too) must never turn into sea (2026-12-26, Zeeland);
    the depths are kept only inside the map's water.
    """
    global _vector_tiles
    import mapbox_vector_tile
    from PIL import ImageDraw

    if _vector_tiles is None:
        _vector_tiles = json.loads(get(VECTOR_TILEJSON))["tiles"][0]
    vz = min(z, 14)
    raw = get(_vector_tiles.replace("{z}", str(vz)).replace("{x}", str(x >> (z - vz))).replace("{y}", str(y >> (z - vz))))
    mask = Image.new("L", (SIZE, SIZE), 0)
    if not raw:
        return np.zeros((SIZE, SIZE), bool)
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    layer = mapbox_vector_tile.decode(raw, default_options={"y_coord_down": True}).get("water")
    if not layer:
        return np.zeros((SIZE, SIZE), bool)
    extent = layer.get("extent", EXTENT)
    # A finer tile is a part of the coarser vector tile.
    up = z - vz
    fx, fy = x - ((x >> up) << up), y - ((y >> up) << up)
    scale = SIZE * 2 ** up / extent
    draw = ImageDraw.Draw(mask)
    for feature in layer["features"]:
        geometry = feature["geometry"]
        polygons = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]] if geometry["type"] == "Polygon" else []
        for rings in polygons:
            for k, ring in enumerate(rings):
                points = [(px * scale - fx * SIZE, py * scale - fy * SIZE) for px, py in ring]
                if len(points) >= 3:
                    draw.polygon(points, fill=255 if k == 0 else 0)
    return np.asarray(mask) > 127


COAST_SEAM_M = 400.0


def merge(land: np.ndarray, sea: np.ndarray, water: np.ndarray, z: int, y: int) -> np.ndarray:
    """Mapterhorn land, EMODnet sea inside the map's water; 0 where the water has no depth (the map's own water shows).

    Water the depths reach is at least 0.6 m deep, so the shallowest colour
    meets the coast. The smoothing lifts the last EMODnet cells at the coast
    above 0 m; water within `COAST_SEAM_M` of real sea takes the shallowest
    depth too, or a light seam of plain water ran along every coast
    (2026-12-26). Lakes further inland keep the map's water. Land below sea
    level stays at 0 m.
    """
    from scipy.ndimage import binary_dilation

    finite = np.isfinite(sea)
    sea_here = water & finite & (sea < 1.5)
    if sea_here.any():
        lat = math.radians(lat_of(y + 0.5, z))
        metres_px = 40075016.7 * math.cos(lat) / (2 ** z * SIZE)
        reach = max(1, math.ceil(COAST_SEAM_M / metres_px))
        if reach < SIZE:
            sea_here |= water & finite & binary_dilation(sea_here, iterations=reach)
    return np.where(sea_here, np.minimum(np.where(finite, sea, 0.0), -0.6), np.where(water, 0.0, np.maximum(land, 0.0))).astype(np.float32)


def height_tile(z: int, x: int, y: int) -> np.ndarray:
    return merge(land_heights(z, x, y), sea_heights(z, x, y), water_mask(z, x, y), z, y)


def sea_from_children(children: list[np.ndarray | None]) -> np.ndarray:
    """A coarser tile's sea from its four children (NaN where a child has none): 2x2 means."""
    mosaic = np.full((SIZE * 2, SIZE * 2), np.nan, np.float32)
    for i, h in enumerate(children):  # order: (0,0), (0,1), (1,0), (1,1) as (cx, cy)
        if h is None:
            continue
        cx, cy = divmod(i, 2)
        mosaic[cy * SIZE:(cy + 1) * SIZE, cx * SIZE:(cx + 1) * SIZE] = np.where(h < -0.5, h, np.nan)
    blocks = mosaic.reshape(SIZE, 2, SIZE, 2)
    with np.errstate(all="ignore"):
        return np.nanmean(blocks, axis=(1, 3))


def wants_detail(h: np.ndarray) -> bool:
    """A child is built finer when it reaches the shelf or the coast."""
    sea = h < -0.5
    return bool(sea.any() and ((h[sea] > SHELF).any() or (h > 0.5).any()))


# --- depth lines -----------------------------------------------------------------------

def chaikin(c: np.ndarray, closed: bool, rounds: int = 2) -> np.ndarray:
    for _ in range(rounds):
        q = 0.75 * c[:-1] + 0.25 * c[1:]
        r = 0.25 * c[:-1] + 0.75 * c[1:]
        mid = np.empty((len(q) * 2, 2))
        mid[0::2], mid[1::2] = q, r
        c = np.vstack([mid, mid[:1]]) if closed else np.vstack([c[:1], mid, c[-1:]])
    return c


def line_tile(h: np.ndarray, z: int) -> bytes | None:
    import contourpy
    import mapbox_vector_tile
    from shapely.geometry import LineString
    surface = np.where(h > 0.5, 5.0, h).astype(np.float64)
    if not (surface < -1).any():
        return None
    gen = contourpy.contour_generator(z=surface, line_type=contourpy.LineType.Separate)
    scale = EXTENT / h.shape[0]
    features = []
    for d in LEVELS[z]:
        for line in gen.lines(-d):
            if len(line) < 4:
                continue
            closed = bool(np.allclose(line[0], line[-1]))
            c = chaikin((line + 0.5) * scale, closed)
            geom = LineString(c).simplify(scale * 0.6)
            if geom.length < scale * 6:
                continue
            features.append({"geometry": geom, "properties": {"d": d, "major": d in MAJOR}})
    if not features:
        return None
    data = mapbox_vector_tile.encode([{"name": "depth", "features": features}],
                                     default_options={"extents": EXTENT, "y_coord_down": True, "quantize_bounds": None})
    return gzip.compress(data)


def crop_up(parent: np.ndarray, dz: int, x: int, y: int) -> np.ndarray:
    """The part of an ancestor's heights under a deeper tile, upsampled to SIZE (cubic)."""
    k = 2 ** dz
    span = SIZE / k
    ox, oy = (x % k) * span, (y % k) * span
    i = (np.arange(SIZE) + 0.5) / SIZE * span - 0.5
    cols, rows = np.meshgrid(ox + i, oy + i)
    return map_coordinates(parent, [rows, cols], order=1, mode="nearest").astype(np.float32)


# --- build -----------------------------------------------------------------------------

def subtree_lines(h: np.ndarray, z: int, x: int, y: int, skip: set[tuple[int, int]], put) -> int:
    """Lines for the children of (z, x, y) not built finer, from this tile's heights, down to LINES_MAXZOOM."""
    count = 0
    stack = [(z + 1, x * 2 + a, y * 2 + b) for a in (0, 1) for b in (0, 1) if (x * 2 + a, y * 2 + b) not in skip]
    while stack:
        cz, cx, cy = stack.pop()
        if cz > LINES_MAXZOOM:
            continue
        lt = line_tile(crop_up(h, cz - z, cx, cy), cz)
        if lt:
            put("l", cz, cx, cy, lt)
            count += 1
        stack.extend((cz + 1, cx * 2 + a, cy * 2 + b) for a in (0, 1) for b in (0, 1))
    return count


def build(out_dir: str, bbox, workers: int) -> None:
    from pmtiles.tile import Compression, TileType, zxy_to_tileid
    from pmtiles.writer import Writer

    os.makedirs(out_dir, exist_ok=True)
    work = tempfile.mkdtemp(prefix="depth-")
    for sub in ("r", "l", "h"):
        os.makedirs(os.path.join(work, sub))

    def put(kind: str, z: int, x: int, y: int, data: bytes) -> None:
        with open(os.path.join(work, kind, str(zxy_to_tileid(z, x, y))), "wb") as f:
            f.write(data)

    def emit(key, h):
        z, x, y = key
        put("r", z, x, y, encode_terrarium(h))
        if z <= LINES_MAXZOOM and z in LEVELS:  # no lines below 5: too dense for the overview
            lt = line_tile(h, z)
            if lt:
                put("l", z, x, y, lt)

    def make(key):
        """One tile at zoom >= 7: fetch, write, and say which children get built finer."""
        z, x, y = key
        h = height_tile(z, x, y)
        if not (h < -0.5).any():
            return key, []
        emit(key, h)
        if z == OPEN_MAXZOOM:
            np.save(os.path.join(work, "h", f"{x}-{y}.npy"), h)
        children = []
        if z < MAXZOOM:
            for cx in (0, 1):
                for cy in (0, 1):
                    quad = h[cy * 256:(cy + 1) * 256, cx * 256:(cx + 1) * 256]
                    if wants_detail(quad):
                        children.append((z + 1, x * 2 + cx, y * 2 + cy))
            if z < LINES_MAXZOOM:
                subtree_lines(h, z, x, y, {(c[1], c[2]) for c in children}, put)
        return key, children

    with cf.ThreadPoolExecutor(workers) as pool:
        # Zoom 7 straight from EMODnet (it fails on larger areas), then finer where it matters.
        level = [(OPEN_MAXZOOM, x, y) for x, y in tiles_in(bbox, OPEN_MAXZOOM)]
        built7: set[tuple[int, int]] = set()
        for z in range(OPEN_MAXZOOM, MAXZOOM + 1):
            started = time.time()
            nxt, built = [], 0
            for i, (key, children) in enumerate(pool.map(make, level)):
                if os.path.exists(os.path.join(work, "r", str(zxy_to_tileid(*key)))):
                    built += 1
                    if z == OPEN_MAXZOOM:
                        built7.add(key[1:])
                nxt.extend(children)
                if i and i % 500 == 0:
                    print(f"  z{z}: {i}/{len(level)}", flush=True)
            print(f"z{z}: {built} height tiles in {time.time() - started:.0f} s", flush=True)
            level = nxt

        # Zoom 6 down to 2 from their children's sea, with their own land.
        below = {(x, y): os.path.join(work, "h", f"{x}-{y}.npy") for x, y in built7}
        for z in range(OPEN_MAXZOOM - 1, MIN_ZOOM - 1, -1):
            parents = sorted({(x // 2, y // 2) for x, y in below})
            def coarse(xy, below=below, z=z):
                px, py = xy
                kids = [np.load(below[(px * 2 + cx, py * 2 + cy)]) if (px * 2 + cx, py * 2 + cy) in below else None
                        for cx in (0, 1) for cy in (0, 1)]
                h = merge(land_heights(z, px, py), sea_from_children(kids), water_mask(z, px, py), z, py)
                if not (h < -0.5).any():
                    return xy, None
                emit((z, px, py), h)
                path = os.path.join(work, "h", f"z{z}-{px}-{py}.npy")
                np.save(path, h)
                return xy, path
            below = {xy: path for xy, path in pool.map(coarse, parents) if path}
            print(f"z{z}: {len(below)} height tiles", flush=True)

    w, s, e, n = bbox
    header = {
        "min_lon_e7": int(w * 1e7), "min_lat_e7": int(s * 1e7), "max_lon_e7": int(e * 1e7), "max_lat_e7": int(n * 1e7),
        "center_zoom": 6, "center_lon_e7": int((w + e) / 2 * 1e7), "center_lat_e7": int((s + n) / 2 * 1e7),
    }
    attribution = "EMODnet Bathymetry Consortium (CC BY 4.0) · Mapterhorn"
    summary = {"bbox": bbox}
    for name, kind, tile_type, compression, top, meta in (
        ("seafloor.pmtiles", "r", TileType.WEBP, Compression.NONE, MAXZOOM, {"attribution": attribution, "encoding": "terrarium"}),
        ("lines.pmtiles", "l", TileType.MVT, Compression.GZIP, LINES_MAXZOOM,
         {"attribution": attribution, "vector_layers": [{"id": "depth", "fields": {"d": "Number", "major": "Boolean"}}]}),
    ):
        ids = sorted(int(f) for f in os.listdir(os.path.join(work, kind)))
        with open(os.path.join(out_dir, name), "wb") as f:
            writer = Writer(f)
            for tile_id in ids:
                with open(os.path.join(work, kind, str(tile_id)), "rb") as t:
                    writer.write_tile(tile_id, t.read())
            writer.finalize({**header, "tile_type": tile_type, "tile_compression": compression, "min_zoom": MIN_ZOOM, "max_zoom": top}, meta)
        size = os.path.getsize(os.path.join(out_dir, name))
        summary[name] = {"tiles": len(ids), "bytes": size}
        print(f"{name}: {len(ids)} tiles, {size / 1e6:.1f} MB", flush=True)
    with open(os.path.join(out_dir, "build.json"), "w") as f:
        json.dump(summary, f, indent=1)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("out")
    parser.add_argument("--bbox", nargs=4, type=float, metavar=("W", "S", "E", "N"), default=EUROPE)
    parser.add_argument("--workers", type=int, default=24)
    args = parser.parse_args(argv)
    build(args.out, tuple(args.bbox), args.workers)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
