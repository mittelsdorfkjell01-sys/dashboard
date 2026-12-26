"""A simulated European wind field for the public map while the real one is off.

Decision 2026-12-26: until the database (Neon) is back, the public map shows a
plausible, moving wind field so the map can be reviewed live and shown to
others. It needs no database and no stored files: every manifest, tile and
point series is computed from one deterministic function of place and time,
so the same URL always returns the same bytes and the CDN may keep them.

The weather is invented but shaped like real weather:

* a westerly background, strongest around 50-55 deg N;
* Atlantic lows that form west of Ireland every 60 h, travel east, deepen and
  fill again over about nine days (counter-clockwise, with inflow);
* the Azores high (clockwise) sitting south-west of Iberia;
* gentle small-scale wobble and a daily cycle (more wind in the afternoon).

The point forecast and the map tiles read the same function, so a tapped
point agrees with the colour under it. Real fields take over as soon as
``WEATHER_FIELD_PUBLIC_ENABLED`` is switched on again.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math

import numpy as np

from app.spatial_fields.contracts_v2 import (
    FIELD_TILE_OVERLAP_V2,
    FIELD_TILE_SIZE_V2,
    WIND_COMPONENT_SCALE_MS_V2,
)
from app.spatial_fields.tile_codec import TileVariable, encode_field_tile


VERSION = "sim1"
MODEL_KEY = "surfwind"
PROVIDER = "surfwind data"
COVERAGE = {"west": -23.5, "south": 29.5, "east": 45.0, "north": 70.5}
RUN_STEP_HOURS = 6
HORIZON_HOURS = 126
SOURCE_ZOOMS = (4, 5)
_EPOCH = datetime(2026, 1, 1, tzinfo=timezone.utc)
_EARTH_KM_PER_DEG = 111.2

# Lows: one forms every 60 h and lives nine days.
_LOW_EVERY_H = 60.0
_LOW_LIFE_H = 216.0
_LOW_RADIUS_KM = 560.0
_LOW_PEAK_MS = 10.5


def _hours(at: datetime) -> float:
    return (at - _EPOCH).total_seconds() / 3600.0


def _low_track(k: int, age_h: float) -> tuple[float, float, float]:
    """Centre longitude/latitude and strength (0..1) of the k-th low."""
    # A fixed scramble of k gives each low its own latitude and speed.
    lat0 = 49.0 + (k * 7919 % 13)
    speed = 6.5 + (k * 104729 % 5) * 0.7  # degrees of longitude per day
    days = age_h / 24.0
    lon = -32.0 + speed * days
    lat = lat0 + 1.1 * days - 0.08 * days * days
    strength = math.sin(math.pi * min(max(age_h / _LOW_LIFE_H, 0.0), 1.0)) ** 1.5
    return lon, lat, strength


def _vortex(lon, lat, centre_lon, centre_lat, peak, radius_km, sign, inflow):
    """Wind of a rotating system: sign +1 counter-clockwise (low), -1 high."""
    dx = (lon - centre_lon) * _EARTH_KM_PER_DEG * np.cos(np.radians(lat))
    dy = (lat - centre_lat) * _EARTH_KM_PER_DEG
    r = np.hypot(dx, dy) + 1e-6
    ratio = r / radius_km
    speed = peak * ratio * np.exp(1.0 - ratio)
    tangential_u = -dy / r * sign
    tangential_v = dx / r * sign
    radial_u = -dx / r * sign
    radial_v = -dy / r * sign
    u = speed * (tangential_u + inflow * radial_u)
    v = speed * (tangential_v + inflow * radial_v)
    depth = peak * np.exp(-ratio * ratio)
    return u, v, depth


def wind_at(lon, lat, at: datetime) -> dict[str, np.ndarray]:
    """u, v, gust (m/s), temperature (degC) and pressure (hPa) at lon/lat."""
    lon = np.asarray(lon, dtype=np.float64)
    lat = np.asarray(lat, dtype=np.float64)
    hours = _hours(at)

    band = np.exp(-(((lat - 53.0) / 11.0) ** 2))
    u = 1.2 + 3.2 * band
    v = 0.6 * np.sin(np.radians(lon * 3.0) + hours / 40.0)
    pressure = 1014.0 + np.zeros_like(lon)

    first = math.floor((hours - _LOW_LIFE_H) / _LOW_EVERY_H) + 1
    last = math.floor(hours / _LOW_EVERY_H)
    for k in range(first, last + 1):
        age = hours - k * _LOW_EVERY_H
        centre_lon, centre_lat, strength = _low_track(k, age)
        if strength <= 0.01:
            continue
        du, dv, depth = _vortex(
            lon, lat, centre_lon, centre_lat,
            _LOW_PEAK_MS * strength, _LOW_RADIUS_KM, +1, 0.35,
        )
        u = u + du
        v = v + dv
        pressure = pressure - depth * 2.2

    # The Azores high breathes a little but never leaves.
    high_lon = -24.0 + 4.0 * math.sin(hours / 90.0)
    high_lat = 37.0 + 2.0 * math.sin(hours / 70.0)
    hu, hv, hdepth = _vortex(lon, lat, high_lon, high_lat, 4.5, 900.0, -1, 0.2)
    u = u + hu
    v = v + hv
    pressure = pressure + hdepth * 1.2

    # Small wobble so the field never looks drawn with a ruler.
    wobble = 0.8 * np.sin(np.radians(lon * 9.0 + lat * 4.0) + hours / 9.0)
    wobble_v = 0.7 * np.cos(np.radians(lon * 5.0 - lat * 8.0) - hours / 11.0)
    u = u + wobble
    v = v + wobble_v

    # Afternoon breeze: more wind around 15 h local solar time.
    solar_hour = (at.hour + at.minute / 60.0 + lon / 15.0) % 24.0
    daily = 0.88 + 0.2 * np.cos((solar_hour - 15.0) / 24.0 * 2.0 * math.pi)
    u = u * daily
    v = v * daily

    speed = np.hypot(u, v)
    gust = speed * 1.35 + 1.5
    temperature = (
        15.0 - 0.55 * (lat - 45.0)
        + 4.0 * np.cos((solar_hour - 15.0) / 24.0 * 2.0 * math.pi)
        - 6.0 * math.cos((at.timetuple().tm_yday - 25.0) / 365.25 * 2.0 * math.pi)
    )
    return {"wind_u": u, "wind_v": v, "wind_gust": gust, "temperature_2m": temperature, "pressure_msl": pressure}


def model_run(now: datetime | None = None) -> datetime:
    """The run the map shows: the last 6-hour step, six hours back, so the
    clock carries a few past hours as a real publication does."""
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    step = now.replace(minute=0, second=0, microsecond=0)
    step -= timedelta(hours=step.hour % RUN_STEP_HOURS)
    return step - timedelta(hours=RUN_STEP_HOURS)


def valid_times(run: datetime) -> list[datetime]:
    return [run + timedelta(hours=step) for step in range(HORIZON_HOURS + 1)]


def iso(at: datetime) -> str:
    return at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def time_key(at: datetime) -> str:
    return at.strftime("%Y%m%dT%HZ")


def parse_time_key(value: str) -> datetime:
    return datetime.strptime(value, "%Y%m%dT%HZ").replace(tzinfo=timezone.utc)


_VARIABLES = (
    {"name": "wind_u", "unit": "m/s", "semantic": "eastward", "height_m": 10},
    {"name": "wind_v", "unit": "m/s", "semantic": "northward", "height_m": 10},
    {"name": "wind_gust", "unit": "m/s", "semantic": "magnitude", "height_m": 10},
)


def manifest_response(asset_prefix: str, now: datetime | None = None) -> dict:
    """The `/weather-fields/wind` answer, in the shape of a real publication."""
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    run = model_run(now)
    times = valid_times(run)
    publication_id = f"{VERSION}-{time_key(run)}"
    manifest = {
        "contract_version": "weather-field-v2",
        "publication_id": publication_id,
        "provider": PROVIDER,
        "model": MODEL_KEY,
        "model_run": iso(run),
        "published_at": iso(run + timedelta(hours=3)),
        "valid_times": [iso(at) for at in times],
        "coverage": dict(COVERAGE),
        "variables": [dict(item) for item in _VARIABLES],
        "compression": "gzip",
        "quality_status": "experimental",
        "freshness": {
            "status": "fresh",
            "age_seconds": int((now - run).total_seconds()),
            "expected_next_run_at": iso(run + timedelta(hours=RUN_STEP_HOURS * 2)),
        },
        "attribution": [],
        "field_template": f"{asset_prefix}/weather-fields/simulated/{VERSION}/wind/{{valid_time}}/{{z}}/{{x}}/{{y}}.swf2.gz",
        "series_template": None,
        "tile_scheme": {
            "tile_size": FIELD_TILE_SIZE_V2,
            "overlap": FIELD_TILE_OVERLAP_V2,
            "lod": [
                {"source_zoom": 4, "consumer_zoom_min": 0, "consumer_zoom_max": 5, "source_decimation": 1},
                {"source_zoom": 5, "consumer_zoom_min": 6, "consumer_zoom_max": 8, "source_decimation": 1},
            ],
        },
    }
    model = {
        "key": MODEL_KEY, "name": "surfwind", "provider": PROVIDER, "primary": True, "priority": 1,
        "freshness": "fresh", "covers_point": True, "covers_viewport": True,
        "covers_time": True, "model_run": iso(run), "coverage": dict(COVERAGE),
        "valid_from": iso(times[0]), "valid_to": iso(times[-1]),
    }
    return {
        "enabled": True,
        "public": True,
        "status": "fresh",
        "publication_id": publication_id,
        "generation": 1,
        "manifest_url": f"{asset_prefix}/weather-fields/simulated/{VERSION}/wind/manifest.json",
        "manifest": manifest,
        "series_manifests": [],
        "available_models": [model],
        "selection": {
            "mode": "auto", "requested_model": None, "selected_model": MODEL_KEY,
            "reason": "coverage_priority", "latitude": None, "longitude": None,
        },
    }


def _tile_lonlat(z: int, x: int, y: int) -> tuple[np.ndarray, np.ndarray]:
    width = FIELD_TILE_SIZE_V2 + FIELD_TILE_OVERLAP_V2 * 2
    pixels = np.arange(width, dtype=np.float64) - FIELD_TILE_OVERLAP_V2 + 0.5
    tiles = float(1 << z)
    lon = (x + pixels / FIELD_TILE_SIZE_V2) / tiles * 360.0 - 180.0
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1.0 - 2.0 * (y + pixels / FIELD_TILE_SIZE_V2) / tiles))))
    return np.meshgrid(lon, lat)


def tile_bytes(at: datetime, z: int, x: int, y: int) -> bytes:
    """One gzip SWF2 tile, cells outside the coverage left as no-data."""
    lon, lat = _tile_lonlat(z, x, y)
    values = wind_at(lon, lat, at)
    outside = (
        (lon < COVERAGE["west"]) | (lon > COVERAGE["east"])
        | (lat < COVERAGE["south"]) | (lat > COVERAGE["north"])
    )
    arrays = {}
    for name in ("wind_u", "wind_v", "wind_gust"):
        array = np.array(values[name], dtype=np.float64)
        array[outside] = np.nan
        arrays[name] = array
    return encode_field_tile(
        arrays,
        metadata={"valid_time": iso(at), "z": z, "x": x, "y": y, "overlap": FIELD_TILE_OVERLAP_V2},
        variables=tuple(TileVariable(name, scale=WIND_COMPONENT_SCALE_MS_V2) for name in ("wind_u", "wind_v", "wind_gust")),
        compression="gzip",
    )


def tile_in_range(z: int, x: int, y: int) -> bool:
    if z not in SOURCE_ZOOMS:
        return False
    n = 1 << z
    if not (0 <= x < n and 0 <= y < n):
        return False
    west = x / n * 360.0 - 180.0
    east = (x + 1) / n * 360.0 - 180.0
    north = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    south = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 1) / n))))
    return east > COVERAGE["west"] and west < COVERAGE["east"] and north > COVERAGE["south"] and south < COVERAGE["north"]


def covers(lon: float, lat: float) -> bool:
    return COVERAGE["west"] <= lon <= COVERAGE["east"] and COVERAGE["south"] <= lat <= COVERAGE["north"]


def sample(lat: float, lon: float, at: datetime, run: datetime) -> dict:
    values = {name: float(np.asarray(array)) for name, array in wind_at(lon, lat, at).items()}
    u, v = values["wind_u"], values["wind_v"]
    speed = math.hypot(u, v)
    direction = (math.degrees(math.atan2(-u, -v)) + 360.0) % 360.0
    return {
        "product": "model_wind",
        "publication_id": f"{VERSION}-{time_key(run)}",
        "generation": 1,
        "run_id": f"{VERSION}-{time_key(run)}",
        "provider": PROVIDER,
        "model": MODEL_KEY,
        "model_run": iso(run),
        "valid_at": iso(at),
        "latitude": lat,
        "longitude": lon,
        "u_ms": round(u, 3),
        "v_ms": round(v, 3),
        "speed_ms": round(speed, 3),
        "direction_from_deg": round(direction, 1),
        "gust_ms": round(values["wind_gust"], 3),
        "temperature_c": round(values["temperature_2m"], 1),
        "precipitation_mm": None,
        "pressure_hpa": round(values["pressure_msl"], 1),
        "cloud_cover_percent": None,
        "interpolation": "analytic",
        "freshness": "fresh",
    }


def sample_series(lat: float, lon: float, now: datetime | None = None) -> dict:
    run = model_run(now)
    return {"samples": [sample(lat, lon, at, run) for at in valid_times(run)]}
