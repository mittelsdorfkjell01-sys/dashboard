"""Terrain response for the map animation (docs/terrain-flow.md)."""

from __future__ import annotations

import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.terrain_flow import SECTORS, TILE_SIZE, VERSION, ZOOM
from app.terrain_flow.dem import TerrariumDem, decode_terrarium
from app.terrain_flow.model import (
    LEE_MAX_REDUCTION,
    SHORE_REDUCTION,
    SPEED_MAX,
    SPEED_MIN,
    TURN_MAX_DEG,
    WAVE_FLOOR,
    flow_basis,
    lee_shelter,
    linear_flow,
    shore_strip,
    terrain_response,
)
from app.terrain_flow.tiles import NEUTRAL_WIND_PNG, compute_tile, encode_waves, encode_wind, in_europe

N, MPP, C = 512, 200.0, 256
WEST, EAST, NORTH = 9, 3, 0  # sector indices: wind FROM 270°, 90°, 0°


def hill(height=300.0, sigma_px=5.0):
    y, x = np.mgrid[0:N, 0:N]
    return height * np.exp(-(((x - C) ** 2 + (y - C) ** 2) / (2 * sigma_px**2)))


def test_flat_ground_changes_nothing():
    response = terrain_response(np.full((N, N), 40.0), MPP)
    for sector in response:
        assert np.allclose(sector.speed, 1.0, atol=1e-4)
        assert np.allclose(sector.turn_deg, 0.0, atol=1e-3)
        assert not sector.turbulence.any()


def test_hill_speeds_up_on_the_crest_and_shelters_its_lee():
    west = terrain_response(hill(), MPP)[WEST]
    crest, lee, upwind = west.speed[C, C], west.speed[C, C + 8], west.speed[C, C - 12]
    assert 1.05 < crest <= SPEED_MAX
    assert lee < 0.9 and lee < upwind
    assert west.turbulence[C, C + 8] > 0.2
    assert west.turbulence[C, C - 12] == 0.0
    # Wind from the east: the lee moves to the west side.
    east = terrain_response(hill(), MPP)[EAST]
    assert east.speed[C, C - 8] == pytest.approx(lee, abs=0.02)


def ridge(height=150.0, drop_px=1):
    """A north–south ridge at column C: a steep east (lee) face for wind from the west."""
    y, x = np.mgrid[0:N, 0:N]
    west_side = np.clip((x - (C - 30)) / 30, 0, 1) * height
    return np.where(x <= C, west_side, np.clip(height - (x - C) * height / drop_px, 0, height)).astype(np.float32)


def test_lee_schlingern_curve_behind_a_steep_ridge():
    """Lee "B Schlingern" (2026-12-27): 45 % loss right behind the crest,
    ~20 % at 20 heights, gone from 30; turbulence 1 → 0.5 at 10 → 0 at 30."""
    height = ridge(600.0)
    loss, turbulence = lee_shelter(height, MPP, 270)
    h_px = 600.0 / MPP  # obstacle height in pixels
    at = lambda n: C + int(round(n * h_px))  # noqa: E731
    assert loss[C, at(2)] == pytest.approx(LEE_MAX_REDUCTION, abs=0.02)
    assert turbulence[C, at(2)] == pytest.approx(1.0, abs=0.05)
    assert loss[C, at(15)] == pytest.approx(0.265, abs=0.04)
    assert 0.1 < loss[C, at(20)] < 0.3
    assert turbulence[C, at(10)] == pytest.approx(0.5, abs=0.08)
    assert loss[C, at(31)] == 0.0 and turbulence[C, at(31)] == 0.0
    # Upwind of the ridge: nothing.
    assert loss[C, C - 40] == 0.0


def test_gentle_slope_makes_no_lee():
    """A long, even 4 % slope down the wind does not separate the flow."""
    y, x = np.mgrid[0:N, 0:N]
    slope = np.clip((N - x) * MPP * 0.04, 0, None).astype(np.float32)
    loss, turbulence = lee_shelter(slope, MPP, 270)
    assert loss[C, C] == 0.0 and turbulence[C, C] == 0.0


def test_offshore_wind_is_slower_and_gustier_near_the_shore():
    """Ablandig "A Tempo": land west, sea east, wind from the west."""
    y, x = np.mgrid[0:N, 0:N]
    water = x > C
    loss, turbulence = shore_strip(water, MPP, 270)
    assert loss[C, C + 1] == pytest.approx(SHORE_REDUCTION * np.exp(-MPP / 400), abs=0.01)
    assert loss[C, C + 1] > loss[C, C + 3] > loss[C, C + 6] >= 0
    assert loss[C, C + 30] == 0.0 and loss[C, C - 5] == 0.0  # open sea, land
    assert turbulence[C, C + 1] > 0.3
    # Onshore wind (from the east): no strip on the water.
    onshore, _ = shore_strip(water, MPP, 90)
    assert not onshore.any()


def test_flow_turns_around_the_hill_and_back():
    west = terrain_response(hill(), MPP)[WEST]
    # North flank, upwind half: eastward flow turns left (towards north, < 0);
    # downwind half it closes in again (> 0). Symmetric to the south.
    assert west.turn_deg[C - 6, C - 6] < -1
    assert west.turn_deg[C - 6, C + 6] > 1
    assert west.turn_deg[C + 6, C - 6] > 1


def test_terrain_wider_than_the_weather_model_is_left_alone():
    """A 40 km mountain is already in ICON: no double counting."""
    y, x = np.mgrid[0:768, 0:768]
    wide = 1500 * np.exp(-(((x - 384) ** 2 + (y - 384) ** 2) / (2 * 200**2)))
    speed, _ = linear_flow(flow_basis(wide, MPP), 270)
    assert np.abs(speed - 1).max() < 0.01


def test_bounds_are_conservative_even_on_cliffs():
    rng = np.random.default_rng(1)
    rough = rng.uniform(0, 2000, (N, N)).astype(np.float32)
    for sector in terrain_response(rough, MPP):
        assert sector.speed.min() >= SPEED_MIN and sector.speed.max() <= SPEED_MAX
        assert np.abs(sector.turn_deg).max() <= TURN_MAX_DEG
        assert 0 <= sector.turbulence.min() and sector.turbulence.max() <= 1
    assert LEE_MAX_REDUCTION < 0.5


def test_closed_bay_damps_waves_but_never_amplifies():
    y, x = np.mgrid[0:N, 0:N]
    elevation = np.full((N, N), -20.0)
    # Land east of the bay and on both sides; the bay opens to the west.
    elevation[((x > C + 10) | (np.abs(y - C) > 15)) & (x > C - 30)] = 30.0
    response = terrain_response(elevation, MPP)
    inside = (C, C + 5)
    assert response[WEST].waves[inside] > 0.8          # sea from the open side
    assert response[EAST].waves[inside] < 0.5          # sea from the closed side
    assert response[NORTH].waves[inside] < 0.8
    assert response[WEST].waves[C, 40] == pytest.approx(1.0)  # open water
    for sector in response:
        assert sector.waves.min() >= WAVE_FLOOR - 1e-6 and sector.waves.max() <= 1.0


def test_encoding_round_trips_and_neutral_is_exact():
    rgb = encode_wind(np.array([1.0, 0.5, 1.3]), np.array([0.0, -40.0, 12.0]), np.array([0.0, 1.0, 0.25]))
    speed = 1 + (rgb[:, 0].astype(float) - 128) / 254
    turn = (rgb[:, 1].astype(float) - 128) / 127 * 45
    assert tuple(rgb[0]) == (128, 128, 0)
    assert speed == pytest.approx([1.0, 0.5, 1.3], abs=0.003)
    assert turn == pytest.approx([0.0, -40.0, 12.0], abs=0.2)
    assert rgb[1, 2] == 127
    # The sea bit (tf2) only where something moves.
    sea = encode_wind(np.array([1.0, 0.8]), np.array([0.0, 0.0]), np.array([0.0, 0.5]), np.array([True, True]))
    assert tuple(sea[0]) == (128, 128, 0)
    assert sea[1, 2] == 128 + 64
    assert list(encode_waves(np.array([1.0, 0.3]))) == [255, 76]


def test_terrarium_decoding():
    rgb = np.array([[[128, 0, 0], [128, 100, 128], [127, 236, 0]]], dtype=np.uint8)
    assert decode_terrarium(rgb).tolist() == [[0.0, 100.5, -20.0]]


def _terrarium_png(height: np.ndarray) -> bytes:
    value = height + 32768.0
    r = np.floor(value / 256)
    g = np.floor(value - r * 256)
    b = np.floor((value - r * 256 - g) * 256)
    buffer = io.BytesIO()
    Image.fromarray(np.stack([r, g, b], -1).astype(np.uint8)).save(buffer, format="PNG")
    return buffer.getvalue()


def _dem_with_hill(tmp_path):
    def fetch(z, x, y):
        if (x, y) == (270, 180):
            return _terrarium_png(hill(500.0, 6.0)[C - 128:C + 128, C - 128:C + 128])
        return _terrarium_png(np.full((TILE_SIZE, TILE_SIZE), -30.0))
    return TerrariumDem(tmp_path / "dem", fetch=fetch)


def test_compute_tile_writes_neutral_for_open_sea(tmp_path):
    dem = _dem_with_hill(tmp_path)
    far = compute_tile(dem, 250, 150)
    assert far.wind == [NEUTRAL_WIND_PNG] * SECTORS
    near = compute_tile(dem, 270, 180)
    image = np.asarray(Image.open(io.BytesIO(near.wind[WEST])))
    assert image.shape == (TILE_SIZE, TILE_SIZE, 3)
    assert image[..., 0].max() > 140 and image[..., 0].min() < 115


def test_api_is_off_by_default_and_serves_tiles_when_on(tmp_path, monkeypatch):
    from app.api import terrain_flow as api
    from app.config import get_settings
    from app.main import app

    client = TestClient(app)
    url = f"/terrain-flow/{VERSION}/wind/{WEST}/{ZOOM}/270/180.png"
    assert in_europe(ZOOM, 270, 180)
    assert client.get(url).status_code == 404

    monkeypatch.setenv("TERRAIN_FLOW_ENABLED", "true")
    monkeypatch.setenv("TERRAIN_FLOW_DIR", str(tmp_path))
    get_settings.cache_clear()
    api._dem.cache_clear()
    monkeypatch.setattr(api, "_dem", lambda _dir: _dem_with_hill(tmp_path))
    try:
        response = client.get(url)
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/png"
        assert "immutable" in response.headers["cache-control"]
        assert client.get(f"/terrain-flow/{VERSION}/wind/{WEST}/8/270/180.png").status_code == 404
        assert client.get(f"/terrain-flow/{VERSION}/wind/12/{ZOOM}/270/180.png").status_code == 422
        assert client.get(f"/terrain-flow/{VERSION}/wind/0/{ZOOM}/10/10.png").status_code == 404  # outside Europe
    finally:
        get_settings.cache_clear()


def test_api_starts_without_scipy():
    """The Vercel bundle has no scipy (api/requirements.txt); importing the app
    must not need it, or every API route fails (2026-12-27)."""
    import subprocess
    import sys

    code = (
        "import sys; sys.modules['scipy'] = None\n"
        "import app.main\n"
        "from app.terrain_flow.model import terrain_response\n"
        "print('ok')\n"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=120)
    assert result.returncode == 0, result.stderr[-2000:]
    assert result.stdout.strip().endswith("ok")
