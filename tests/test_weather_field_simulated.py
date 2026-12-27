"""The simulated wind field that stands in while the database is off."""

from __future__ import annotations

from datetime import datetime, timezone

import numpy as np
from fastapi.testclient import TestClient

from app.spatial_fields import simulated
from app.spatial_fields.tile_codec import decode_field_tile


NOW = datetime(2026, 12, 26, 20, 15, tzinfo=timezone.utc)


def test_wind_is_plausible_and_moves():
    lon, lat = np.meshgrid(np.arange(-23, 45, 0.5), np.arange(30, 70, 0.5))
    run = simulated.model_run(NOW)
    first = simulated.wind_at(lon, lat, run)
    later = simulated.wind_at(lon, lat, simulated.valid_times(run)[24])
    speed_kn = np.hypot(first["wind_u"], first["wind_v"]) * 1.944
    assert 8 < float(np.median(speed_kn)) < 20
    assert float(speed_kn.max()) < 50
    assert float(np.abs(later["wind_u"] - first["wind_u"]).mean()) > 0.5
    assert np.all(first["wind_gust"] > np.hypot(first["wind_u"], first["wind_v"]))


def test_run_and_times_follow_the_clock():
    run = simulated.model_run(NOW)
    assert run == datetime(2026, 12, 26, 12, tzinfo=timezone.utc)
    times = simulated.valid_times(run)
    assert times[0] == run and len(times) == simulated.HORIZON_HOURS + 1
    assert times[0] < NOW < times[-1]


def test_tile_decodes_and_matches_point_sample():
    run = simulated.model_run(NOW)
    at = simulated.valid_times(run)[6]
    tile = decode_field_tile(simulated.tile_bytes(at, 5, 15, 10), compression="gzip")
    assert tile.header["z"] == 5 and tile.header["overlap"] == 1
    assert tile.arrays["wind_u"].shape == (130, 130)
    # Centre pixel of the tile against the analytic point sample.
    lon_grid, lat_grid = simulated._tile_lonlat(5, 15, 10)
    lon, lat = float(lon_grid[65, 65]), float(lat_grid[65, 65])
    point = simulated.sample(lat, lon, at, run)
    assert abs(tile.arrays["wind_u"][65, 65] - point["u_ms"]) < 0.06
    assert abs(tile.arrays["wind_v"][65, 65] - point["v_ms"]) < 0.06
    assert simulated.tile_in_range(5, 15, 10)
    assert not simulated.tile_in_range(6, 30, 20)
    assert not simulated.tile_in_range(4, 0, 0)


def test_api_serves_the_simulation_only_while_real_fields_are_off(monkeypatch):
    from app.config import get_settings
    from app.main import app

    client = TestClient(app)
    off = client.get("/weather-fields/wind").json()
    assert off.get("enabled") is not True

    monkeypatch.setenv("WEATHER_FIELD_SIMULATED", "true")
    monkeypatch.setenv("WEATHER_FIELD_PUBLIC_ENABLED", "false")
    get_settings.cache_clear()
    try:
        body = client.get("/weather-fields/wind").json()
        assert body["enabled"] is True and body["manifest"]["model"] == simulated.MODEL_KEY
        template = body["manifest"]["field_template"]
        first = body["manifest"]["valid_times"][0]
        key = datetime.fromisoformat(first.replace("Z", "+00:00")).strftime("%Y%m%dT%HZ")
        tile = client.get(template.replace("{valid_time}", key).replace("{z}", "5").replace("{x}", "16").replace("{y}", "10"))
        assert tile.status_code == 200
        assert "immutable" in tile.headers["cache-control"]
        assert decode_field_tile(tile.content, compression="gzip").header["x"] == 16
        assert client.get(template.replace("{valid_time}", key).replace("{z}", "7").replace("{x}", "1").replace("{y}", "1")).status_code == 404

        series = client.get("/weather-fields/wind/sample/series?lat=36.0&lon=-5.6").json()
        assert len(series["samples"]) == simulated.HORIZON_HOURS + 1
        assert client.get("/weather-fields/wind/sample/series?lat=10&lon=-60").status_code == 404
        sample = client.get(f"/weather-fields/wind/sample?lat=54&lon=10&valid_at={first}").json()
        assert sample["model"] == simulated.MODEL_KEY and sample["speed_ms"] > 0

        # The real field wins as soon as it is public again.
        monkeypatch.setenv("WEATHER_FIELD_PUBLIC_ENABLED", "true")
        get_settings.cache_clear()
        assert client.get(template.replace("{valid_time}", key).replace("{z}", "5").replace("{x}", "16").replace("{y}", "10")).status_code == 404
    finally:
        get_settings.cache_clear()
