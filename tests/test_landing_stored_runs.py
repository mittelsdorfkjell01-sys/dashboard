"""Landing rows from the publisher's stored good hours (2026-12-25).

The rows must rank exactly as before, while a row refresh reads only the
stored runs (a few hundred bytes per spot) instead of every spot's hourly
forecast. Spots whose rule inputs changed since their snapshot fall back to
the forecast days.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import random
import uuid

import pytest
from fastapi.testclient import TestClient
from geoalchemy2.shape import from_shape
from shapely.geometry import Point

from app.live.cache import InMemoryCache
from app.live.deps import get_cache, get_om_client
from app.main import app
from app.models import ForecastSnapshot, Region, Spot
from app.recommendations import landing
from app.recommendations.landing import (
    day_result,
    day_results_from_runs,
    good_runs,
    landing_document,
    params_fingerprint,
    upcoming_hours,
)
from app.scoring.params import get_params

KITE = get_params("kitesurf")
SURF = get_params("surf")
OPEN = {"facing": 180, "usable_wind_directions": [{"min": 0, "max": 359}]}
START = datetime(2026, 12, 25, 6, tzinfo=timezone.utc)


def _random_days(rng: random.Random) -> list[dict]:
    days = []
    for day in range(10):
        hours = []
        for hour in range(16):
            hours.append({
                "time": (START + timedelta(days=day, hours=hour)).isoformat(),
                "wind": rng.choice([None, 8, 12.9, 13, 15, 19, 26, 34, 36]),
                "dir": rng.choice([180, 200, 20]),
                "swell": rng.choice([None, 0.5, 0.8, 1.4, 3.0]),
                "period": rng.choice([None, 6, 8, 11]),
                "is_day": rng.random() > 0.15,
            })
        days.append({"hours": hours})
    return days


@pytest.mark.parametrize("seed", range(25))
def test_stored_runs_equal_the_live_rule_at_any_time(seed):
    rng = random.Random(seed)
    days = _random_days(rng)
    for sport, params in (("kitesurf", KITE), ("surf", SURF)):
        runs = good_runs(days, sport, OPEN, params)
        for offset_hours in (0, 3.5, 9, 30, 100):
            now = START + timedelta(hours=offset_hours)
            expected = {}
            for index, day in enumerate(days):
                result = day_result(upcoming_hours(day, now), sport, OPEN, params)
                if result is not None:
                    expected[index] = result
            got = day_results_from_runs(runs, now)
            assert got.keys() == expected.keys()
            for index, result in expected.items():
                assert got[index].hours == result.hours
                assert got[index].strength == pytest.approx(result.strength, abs=1e-3)


def test_document_keeps_only_runs_long_enough_for_a_window():
    hour = lambda h, wind: {  # noqa: E731
        "time": (START + timedelta(hours=h)).isoformat(), "wind": wind, "dir": 180, "is_day": True,
    }
    days = [{"hours": [hour(0, 20), hour(1, 20), hour(2, 5), hour(3, 20), hour(4, 20), hour(5, 20)]}]
    document = landing_document(
        days, coords=None, editorial=OPEN, sports=["kitesurf", "unknown"],
        params_by_sport={"kitesurf": KITE}, inputs_md5="abc",
    )
    assert document["inputs"] == "abc"
    assert document["params"] == {"kitesurf": params_fingerprint(KITE)}
    [run] = document["sports"]["kitesurf"]
    assert run[0] == 0 and run[1] == int((START + timedelta(hours=3)).timestamp())
    assert len(run[2]) == 3


# --- API, the way production runs it (no provider fallback) ----------------


def _days(wind_now: float, wind_later: float) -> list[dict]:
    tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
    start = datetime(tomorrow.year, tomorrow.month, tomorrow.day, 9, tzinfo=timezone.utc)
    days = []
    for day in range(10):
        wind = wind_now if day < 2 else (wind_later if day == 5 else 5)
        days.append({
            "date": (start + timedelta(days=day)).date().isoformat(),
            "detail": "hourly",
            "hours": [
                {
                    "time": (start + timedelta(days=day, hours=hour)).isoformat(),
                    "wind": wind, "dir": 180, "is_day": True,
                }
                for hour in range(4)
            ],
        })
    return days


@pytest.fixture
def stored_catalog(db, monkeypatch):
    monkeypatch.setattr(landing, "provider_fallback_allowed", lambda: False)
    suffix = uuid.uuid4().hex[:8]
    region = Region(
        slug=f"stored-{suffix}", name=f"Stored {suffix}",
        center=from_shape(Point(10.0, 54.0), srid=4326),
    )
    db.add(region)
    db.flush()
    winds = [(16, 20), (24, 20), (5, 16), (5, 28), (30, 5)]
    spots = []
    for index, (now_wind, later_wind) in enumerate(winds):
        spot = Spot(
            slug=f"stored-{index}-{suffix}", name=f"Stored {index} {suffix}",
            region_id=region.id,
            location=from_shape(Point(10.0 + index / 10, 54.0), srid=4326),
            sports=["wing"], water_type=["sea"], bottom_type=["sand"],
            level=["advanced"], status="published", facing=180,
            editorial={"usable_wind_directions": [{"min": 120, "max": 240}]},
        )
        db.add(spot)
        spots.append((spot, _days(now_wind, later_wind)))
    db.commit()
    params = get_params("wing", db)
    now = datetime.now(timezone.utc)
    for spot, days in spots:
        db.refresh(spot)
        document = landing_document(
            days, coords=None, editorial=landing.spot_editorial(spot), sports=["wing"],
            params_by_sport={"wing": params}, inputs_md5=spot.season_inputs_md5,
        )
        db.add(ForecastSnapshot(
            spot_id=spot.id, generated_at=now, valid_until=now + timedelta(hours=3),
            consensus_version="test", physics_version="test", quality_level="baseline",
            fallback_status="test", payload={"days": days},
            internal={"landing": document}, active=True,
        ))
    db.commit()
    cache = InMemoryCache()
    app.dependency_overrides[get_cache] = lambda: cache
    app.dependency_overrides[get_om_client] = lambda: object()
    yield [spot for spot, _days_ in spots]
    app.dependency_overrides.pop(get_cache, None)
    app.dependency_overrides.pop(get_om_client, None)


def _spy(read: list, original, db, ids):
    ids = list(ids)
    read.append(ids)
    return original(db, ids)


def _ids(response, spots) -> list[str]:
    assert response.status_code == 200, response.text
    ours = {str(spot.id) for spot in spots}
    return [row["id"] for row in response.json() if row["id"] in ours]


def test_rows_rank_from_stored_runs_without_reading_forecast_days(stored_catalog, monkeypatch):
    spots = stored_catalog
    read = []
    original = landing.persisted_forecast_days
    monkeypatch.setattr(
        landing, "persisted_forecast_days",
        lambda db_, ids: _spy(read, original, db_, ids),
    )
    client = TestClient(app)
    now_row = _ids(client.get("/recommendations", params={"sport": "wing", "surface": "now", "limit": 15}), spots)
    assert now_row == [str(spots[4].id), str(spots[1].id), str(spots[0].id)]
    week = _ids(client.get("/recommendations", params={"sport": "wing", "surface": "next_week", "limit": 15}), spots)
    assert week[0] == str(spots[3].id)
    assert set(week[1:3]) == {str(spots[0].id), str(spots[1].id)}
    assert week[3:] == [str(spots[2].id)]
    # Every spot had current stored runs: no hourly series left the database.
    assert all(not ids for ids in read)


def test_changed_rule_inputs_fall_back_to_the_forecast_days(stored_catalog, db, monkeypatch):
    spots = stored_catalog
    # Turning the usable directions away from the wind (180°) must remove the
    # spot even though its stored runs still say "good".
    target = spots[4]
    target.editorial = {"usable_wind_directions": [{"min": 0, "max": 60}]}
    db.commit()
    read = []
    original = landing.persisted_forecast_days
    monkeypatch.setattr(
        landing, "persisted_forecast_days",
        lambda db_, ids: _spy(read, original, db_, ids),
    )
    response = TestClient(app).get(
        "/recommendations", params={"sport": "wing", "surface": "now", "limit": 15},
    )
    assert _ids(response, spots) == [str(spots[1].id), str(spots[0].id)]
    assert [target.id] in read
