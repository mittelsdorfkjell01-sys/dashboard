"""Landing rows: published threshold rule, next-week de-duplication, regions,
and the daily editorial classics pick."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import uuid

import pytest
from fastapi.testclient import TestClient
from geoalchemy2.shape import from_shape
from shapely.geometry import Point

from app.live.cache import InMemoryCache
from app.live.deps import get_cache, get_om_client
from app.main import app
from app.models import Region, Spot
from app.recommendations.landing import (
    MIN_WINDOW_HOURS,
    SpotWindows,
    _rank_for,
    day_qualifies,
    editorial_classics,
    hour_qualifies,
    NEXT_WEEK_DAYS,
    NOW_DAYS,
)
from app.scoring.params import get_params

KITE = get_params("kitesurf")
SURF = get_params("surf")
OPEN = {"facing": 180, "usable_wind_directions": [{"min": 0, "max": 359}]}


def _hour(**values) -> dict:
    return {"is_day": True, "dir": 180, **values}


# --- the rule itself -------------------------------------------------------


@pytest.mark.parametrize(
    ("wind", "expected"),
    [(12.9, False), (13, True), (24, True), (35, True), (35.1, False), (None, False)],
)
def test_wind_threshold_is_13_to_35_knots(wind, expected):
    assert hour_qualifies(_hour(wind=wind), "kitesurf", OPEN, KITE) is expected


def test_wind_hour_ignores_the_sport_scoring_band_but_keeps_direction_gate():
    blocked = {"facing": 180, "usable_wind_directions": [{"min": 0, "max": 90}]}
    assert hour_qualifies(_hour(wind=14, dir=180), "kitesurf", blocked, KITE) is False
    assert hour_qualifies(_hour(wind=14, dir=45), "kitesurf", blocked, KITE) is True


def test_night_hours_never_count():
    assert hour_qualifies({"is_day": False, "wind": 20, "dir": 180}, "kitesurf", OPEN, KITE) is False


@pytest.mark.parametrize(
    ("swell", "period", "wind", "wind_dir", "expected"),
    [
        (0.8, 8, 5, 180, True),
        (0.7, 10, 5, 180, False),  # too small
        (1.5, 7, 5, 180, False),  # period too short
        (1.2, 10, 18, 170, False),  # strong onshore wind spoils it
        (1.2, 10, 18, 0, True),  # same strength offshore is fine
    ],
)
def test_surf_threshold(swell, period, wind, wind_dir, expected):
    editorial = {"facing": 180}
    hour = _hour(swell=swell, period=period, wind=wind, dir=wind_dir)
    assert hour_qualifies(hour, "surf", editorial, SURF) is expected


def test_day_needs_consecutive_window():
    good, calm = _hour(wind=18), _hour(wind=6)
    scattered = {"hours": [good, calm, good, calm, good, calm]}
    window = {"hours": [calm] + [good] * MIN_WINDOW_HOURS + [calm]}
    assert day_qualifies(scattered, "kitesurf", OPEN, KITE) is False
    assert day_qualifies(window, "kitesurf", OPEN, KITE) is True


def test_rank_orders_by_days_then_hours():
    a, b, c = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    windows = {
        a: SpotWindows(a, "A", None, (0,), {0: 3}),
        b: SpotWindows(b, "B", None, (0, 1), {0: 3, 1: 3}),
        c: SpotWindows(c, "C", None, (0,), {0: 8}),
    }
    assert _rank_for(windows, NOW_DAYS) == [b, c, a]
    assert _rank_for(windows, NEXT_WEEK_DAYS) == []


# --- API -------------------------------------------------------------------


def _forecast_for(windy_now: set[str], windy_later: set[str]):
    start = datetime(2026, 7, 1, 9, tzinfo=timezone.utc)

    def series(spot_id, *_args, **_kwargs):
        days = []
        for day in range(10):
            windy = str(spot_id) in (windy_now if day < 2 else windy_later)
            days.append({
                "date": (start + timedelta(days=day)).date().isoformat(),
                "hours": [
                    {
                        "time": (start + timedelta(days=day, hours=hour)).isoformat(),
                        "wind": 20 if windy else 5,
                        "dir": 180,
                        "is_day": True,
                    }
                    for hour in range(4)
                ],
            })
        return {"days": days}

    return series


@pytest.fixture
def landing_catalog(db, monkeypatch):
    # A sport no other fixture uses keeps the shared test database out of the
    # assertions below.
    suffix = uuid.uuid4().hex[:8]
    region = Region(
        slug=f"landing-{suffix}", name=f"Landing {suffix}",
        center=from_shape(Point(10.0, 54.0), srid=4326),
    )
    db.add(region)
    db.flush()
    spots = []
    for index in range(4):
        spot = Spot(
            slug=f"landing-{index}-{suffix}",
            name=f"Landing {index} {suffix}",
            region_id=region.id,
            location=from_shape(Point(10.0 + index / 10, 54.0), srid=4326),
            sports=["wing"],
            water_type=["sea"],
            bottom_type=["sand"],
            level=["advanced"],
            status="published",
            facing=180,
            editorial={"usable_wind_directions": [{"min": 120, "max": 240}]},
        )
        db.add(spot)
        spots.append(spot)
    db.commit()
    ids = [str(spot.id) for spot in spots]
    # Spots 0+1 are windy now and later; spot 2 only later; spot 3 never.
    monkeypatch.setattr(
        "app.live.service.get_forecast_series",
        _forecast_for(windy_now={ids[0], ids[1]}, windy_later={ids[0], ids[1], ids[2]}),
    )
    cache = InMemoryCache()
    app.dependency_overrides[get_cache] = lambda: cache
    app.dependency_overrides[get_om_client] = lambda: object()
    yield region, spots
    app.dependency_overrides.pop(get_cache, None)
    app.dependency_overrides.pop(get_om_client, None)


def _ids(response) -> list[str]:
    assert response.status_code == 200, response.text
    assert response.headers["x-surfwinddata-decision-mode"] == "forecast-threshold"
    assert all("score" not in row and "rating" not in row for row in response.json())
    return [row["id"] for row in response.json()]


def test_now_lists_only_spots_meeting_the_rule(landing_catalog):
    _region, spots = landing_catalog
    now = _ids(TestClient(app).get("/recommendations", params={"sport": "wing", "surface": "now"}))
    assert set(now) & {str(s.id) for s in spots} == {str(spots[0].id), str(spots[1].id)}


def test_next_week_prefers_spots_not_already_shown_now(landing_catalog):
    _region, spots = landing_catalog
    client = TestClient(app)
    week = _ids(client.get("/recommendations", params={"sport": "wing", "surface": "next_week"}))
    ours = [spot_id for spot_id in week if spot_id in {str(s.id) for s in spots}]
    # Spot 2 is the only fresh one; with fewer than five fresh spots the row
    # fills up with the repeats, after the fresh spot.
    assert ours[0] == str(spots[2].id)
    assert str(spots[3].id) not in ours


def test_regions_row_counts_spots_and_days(landing_catalog):
    region, _spots = landing_catalog
    response = TestClient(app).get("/recommendations/regions", params={"sport": "wing", "limit": 12})
    assert response.status_code == 200, response.text
    assert response.headers["x-surfwinddata-decision-mode"] == "forecast-threshold"
    row = next(item for item in response.json() if item["id"] == str(region.id))
    assert row["spot_count"] == 4
    assert row["qualifying_spots"] == 3
    assert row["qualifying_days"] == 10
    assert "score" not in row


def test_tier_is_validated():
    client = TestClient(app)
    assert client.get("/recommendations", params={"surface": "now", "tier": "world_class"}).status_code == 422
    assert client.get("/recommendations", params={"surface": "season", "tier": "legendary"}).status_code == 422


# --- editorial classics ----------------------------------------------------


def test_editorial_classics_pick_one_tier_daily_and_stably(db, monkeypatch):
    calls: list[str] = []

    def fake_scores(spot, sport, *_args, **_kwargs):
        calls.append(spot.slug)
        good = spot.slug.startswith("classic-good")
        return [0.9 if good else 0.0] * 52

    monkeypatch.setattr("app.recommendations.landing.spot_week_scores", fake_scores)
    suffix = uuid.uuid4().hex[:8]
    for index in range(6):
        db.add(Spot(
            slug=f"classic-good-{index}-{suffix}", name=f"Good {index} {suffix}",
            location=from_shape(Point(10.0, 54.0), srid=4326),
            sports=["wing"], status="published", editorial_classification="world_class",
        ))
    db.add(Spot(
        slug=f"classic-calm-{suffix}", name=f"Calm {suffix}",
        location=from_shape(Point(10.0, 54.0), srid=4326),
        sports=["wing"], status="published", editorial_classification="world_class",
    ))
    db.add(Spot(
        slug=f"classic-trip-{suffix}", name=f"Trip {suffix}",
        location=from_shape(Point(10.0, 54.0), srid=4326),
        sports=["wing"], status="published", editorial_classification="worth_trip",
    ))
    db.commit()

    def pick(day: date) -> list[str]:
        return [
            spot.slug for spot in editorial_classics(
                db, tier="world_class", sports=("wing",), weeks=(27, 31),
                cache=InMemoryCache(), limit=5, today=day,
            )
        ]

    first = pick(date(2026, 7, 1))
    assert len(first) == 5
    assert all(slug.startswith("classic-good") or not slug.endswith(suffix) for slug in first)
    assert f"classic-calm-{suffix}" not in first
    assert f"classic-trip-{suffix}" not in first
    # Same day, same pick (cacheable); the pick may rotate on another day.
    assert pick(date(2026, 7, 1)) == first
