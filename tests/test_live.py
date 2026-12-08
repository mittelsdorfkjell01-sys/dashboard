"""Mocked Open-Meteo tests for the live path. No network, no database."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import time

import pytest

from app.live.cache import (
    FailOpenCache,
    InMemoryCache,
    cache_metrics_snapshot,
)
from app.live.models import AROME, BEST_MATCH, ICON_D2, ICON_EU, select_model
from app.live.service import (
    _cached_nowcast,
    get_live_conditions,
    get_live_wind_baseline_for_spot,
)
from tests.live_helpers import FakeDB, FakeOpenMeteoClient, make_spot


# --- model selection -------------------------------------------------------

def test_select_model_regional_domains():
    assert select_model(48.8, 2.3) == AROME       # Paris / France
    assert select_model(52.5, 13.4) == ICON_D2    # Berlin / central EU
    assert select_model(36.0128, -5.6035) == ICON_EU  # Tarifa / wider EU
    assert select_model(0.0, -30.0) == BEST_MATCH     # mid-Atlantic


def test_select_model_respects_pref():
    # model_pref always wins, even where a regional model would apply
    assert select_model(48.8, 2.3, pref="gfs") == "gfs"


def test_redis_cache_fails_open_when_redis_is_down():
    """A Redis outage must degrade to a miss / no-op, not raise — the live path
    is meant to fetch fresh, not 500, when the cache is unavailable."""
    import redis

    from app.live.cache import RedisCache

    cache = RedisCache.__new__(RedisCache)  # skip real connection

    class _DeadRedis:
        def get(self, key):
            raise redis.ConnectionError("boom")

        def set(self, key, value, ex=None):
            raise redis.ConnectionError("boom")

    cache._r = _DeadRedis()
    assert cache.get("om:x") is None  # reported as a miss
    cache.set("om:x", {"a": 1}, ttl=10)  # swallowed, no raise


def test_redis_cache_discards_corrupt_json_as_a_miss():
    from app.live.cache import RedisCache

    deleted: list[str] = []

    class _CorruptRedis:
        def get(self, _key):
            return b"{not-json"

        def delete(self, key):
            deleted.append(key)

    cache = RedisCache.__new__(RedisCache)
    cache._r = _CorruptRedis()
    assert cache.get("om:broken") is None
    assert deleted == ["om:broken"]


def test_fail_open_cache_exposes_bounded_namespace_metrics():
    cache_metrics_snapshot(reset=True)
    cache = FailOpenCache(InMemoryCache(), InMemoryCache())
    assert cache.get("om:model:1:2:live") is None
    cache.set("om:model:1:2:live", {"ok": True}, 30)
    assert cache.get("om:model:1:2:live")["ok"] is True

    metrics = cache_metrics_snapshot(reset=True)["namespaces"]["om"]
    assert metrics["requests"] == 2
    assert metrics["hits"] == 1
    assert metrics["misses"] == 1
    assert metrics["writes"] == 1


def test_cache_envelope_preserves_capture_time():
    cache = InMemoryCache()
    cache.set("weather", {"value": 1}, ttl=10)
    hit = cache.get("weather")
    assert hit["value"] == 1
    assert hit["_cache_captured_at"].endswith("+00:00")


def test_cache_envelope_does_not_replace_provider_capture_time():
    captured = "2026-08-29T10:15:30.123456+00:00"
    cache = InMemoryCache()
    cache.set("weather", {"_cache_captured_at": captured}, ttl=10)
    assert cache.get("weather")["_cache_captured_at"] == captured


def test_in_memory_cache_evicts_oldest_entry_at_its_limit():
    cache = InMemoryCache(max_entries=2)
    cache.set("oldest", {"value": 1}, ttl=10)
    cache.set("middle", {"value": 2}, ttl=10)
    cache.set("newest", {"value": 3}, ttl=10)

    assert cache.get("oldest") is None
    assert cache.get("middle")["value"] == 2
    assert cache.get("newest")["value"] == 3


def test_in_memory_cache_get_many_returns_live_entries_only():
    now = [10.0]
    cache = InMemoryCache(clock=lambda: now[0])
    cache.set("one", {"value": 1}, ttl=10)
    cache.set("two", {"value": 2}, ttl=1)
    now[0] = 12.0

    assert cache.get_many(["one", "two", "missing"]) == {
        "one": {"value": 1}
    }






def test_default_weather_cache_is_redis_first_with_memory_fallback():
    import app.live.cache as cache_module

    cache_module._default_cache = None
    assert isinstance(cache_module.default_cache(), cache_module.FailOpenCache)


# --- cache hit / miss ------------------------------------------------------

def test_second_call_hits_cache_no_http():
    spot = make_spot()
    db = FakeDB(spot)
    client = FakeOpenMeteoClient()
    cache = InMemoryCache()

    get_live_conditions(spot.id, db=db, client=client, cache=cache)
    assert client.forecast_calls == 1
    assert client.marine_calls == 1

    # within TTL -> served from cache, no new HTTP calls
    get_live_conditions(spot.id, db=db, client=client, cache=cache)
    assert client.forecast_calls == 1
    assert client.marine_calls == 1

def test_provider_cold_miss_is_single_flight():
    class _SlowClient:
        def __init__(self):
            self.calls = 0

        def fetch_forecast(self, _lat, _lon, _models, _days):
            self.calls += 1
            time.sleep(0.05)
            return {"value": self.calls}

    client = _SlowClient()
    cache = InMemoryCache()
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(
            pool.map(
                lambda _index: _cached_nowcast(
                    54.0,
                    10.0,
                    "icon",
                    client=client,
                    cache=cache,
                ),
                range(2),
            )
        )

    assert client.calls == 1
    assert [result["value"] for result in results] == [1, 1]


def test_shadow_baseline_fetch_skips_marine_and_station_products():
    spot = make_spot()
    client = FakeOpenMeteoClient()
    baseline, model_ids = get_live_wind_baseline_for_spot(
        spot,
        client=client,
        cache=InMemoryCache(),
    )
    assert client.forecast_calls == 1
    assert client.marine_calls == 0
    assert baseline["product_type"] == "live_wind"
    assert baseline["status"] == "baseline"
    assert baseline["station_count"] == 0
    assert model_ids


def test_live_conditions_shape_and_model():
    spot = make_spot(model_pref="icon_d2")
    out = get_live_conditions(
        spot.id, db=FakeDB(spot), client=FakeOpenMeteoClient(), cache=InMemoryCache()
    )
    assert out["model"] == "icon_d2"  # honoured model_pref
    assert out["live_wind"]["status"] == "baseline"
    assert out["live_wind"]["fallback_reason"] == "station_residuals_unavailable"
    assert out["live_wind"]["wind_speed_ms"] == pytest.approx(10.0)
    assert out["live_wind"]["correction_u_ms"] == 0
    assert out["live_wind"]["correction_v_ms"] == 0
    cur = out["current"]
    assert set(cur) == {
        "wind", "gust", "dir", "wind_u_ms", "wind_v_ms", "air", "sst", "swell", "period", "swell_dir",
        "wind_spread", "gust_spread", "wind_ms", "gust_ms", "waves",
        "coastal_normal_deg", "coastal_classification", "wave_coastal_classification",
    }
    assert cur["wind"] == 19.4  # 10 m/s consensus exposed as compatibility knots
    assert cur["sst"] == 20.0


def test_station_selection_receives_the_common_target_nowcast_sector(monkeypatch):
    selected_with = {}

    def fake_measurement(
        db, spot_id, *, cache=None, wind_direction_deg=None
    ):
        selected_with["wind_direction_deg"] = wind_direction_deg
        return None

    monkeypatch.setattr("app.live.service._latest_measurement", fake_measurement)
    spot = make_spot()
    out = get_live_conditions(
        spot.id,
        db=FakeDB(spot),
        client=FakeOpenMeteoClient(),
        cache=InMemoryCache(),
    )

    assert selected_with["wind_direction_deg"] == out["current"]["dir"]


def test_wave_components_populate_all_four_when_provider_has_them():
    """total_wave + wind_sea + primary_swell + secondary_swell all flow through
    when the marine payload carries them (Open-Meteo returns wind_wave_* and
    secondary_swell_wave_* alongside the total/primary fields)."""
    spot = make_spot()
    out = get_live_conditions(spot.id, db=FakeDB(spot), client=FakeOpenMeteoClient(), cache=InMemoryCache())
    waves = out["current"]["waves"]
    assert waves["total_wave"]["significant_height_m"] == 1.6
    assert waves["wind_sea"]["significant_height_m"] == 0.7
    assert waves["primary_swell"]["significant_height_m"] == 1.2
    assert waves["secondary_swell"]["significant_height_m"] == 0.4
    assert waves["secondary_swell"]["mean_direction_from_deg"] == 190.0


def test_wave_components_omit_absent_components():
    """A marine payload with no wind-sea / secondary-swell fields yields None for
    those components — never an empty placeholder card."""
    spot = make_spot()
    client = FakeOpenMeteoClient()
    original = client.fetch_marine

    def _stripped(lat, lon, days=7):
        data = original(lat, lon, days)
        for block in ("current", "hourly"):
            for key in list(data[block]):
                if key.startswith("wind_wave") or key.startswith("secondary_swell_wave"):
                    del data[block][key]
        return data

    client.fetch_marine = _stripped
    out = get_live_conditions(spot.id, db=FakeDB(spot), client=client, cache=InMemoryCache())
    waves = out["current"]["waves"]
    assert waves["wind_sea"] is None
    assert waves["secondary_swell"] is None
    assert waves["primary_swell"]["significant_height_m"] == 1.2


def test_wind_vector_components_are_consistent_with_speed_and_direction():
    """wind_u_ms/wind_v_ms are the consensus vector's true components, so
    reconstructing speed/direction from them matches the exported wind_ms/dir."""
    from app.weather.vectors import uv_to_wind

    spot = make_spot()
    out = get_live_conditions(spot.id, db=FakeDB(spot), client=FakeOpenMeteoClient(), cache=InMemoryCache())
    cur = out["current"]
    assert cur["wind_u_ms"] is not None and cur["wind_v_ms"] is not None
    speed, direction = uv_to_wind(cur["wind_u_ms"], cur["wind_v_ms"])
    assert speed == pytest.approx(cur["wind_ms"], abs=1e-2)
    assert direction == pytest.approx(cur["dir"], abs=0.2)


def test_unknown_spot_raises_lookup():
    spot = make_spot()
    other = make_spot()
    with pytest.raises(LookupError):
        get_live_conditions(
            other.id, db=FakeDB(spot), client=FakeOpenMeteoClient(),
            cache=InMemoryCache(),
        )

















# --- multi-model consensus + spread (Sprint 18) ----------------------------

def test_live_conditions_expose_consensus_band():
    spot = make_spot()
    out = get_live_conditions(
        spot.id, db=FakeDB(spot), client=FakeOpenMeteoClient(), cache=InMemoryCache()
    )
    assert len(out["models"]) >= 3            # several models fetched in one request
    cur = out["current"]
    assert cur["wind"] == 19.4                # weighted hourly consensus, exposed in knots
    band = cur["wind_spread"]                 # "now" spread from the current hour
    assert band["n"] == len(out["models"])    # all models present in the band
    assert band["low"] <= band["median"] <= band["high"]
