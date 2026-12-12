"""Landing rows "Aktuelle Topspots" / "Für nächste Woche vormerken": the
published threshold rule, strongest-first order, and repeats only when a spot
is good in both periods."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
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
    NEXT_WEEK_DAYS,
    NOW_DAYS,
    DayResult,
    SpotWindows,
    day_qualifies,
    day_result,
    hour_qualifies,
    rank_for,
    upcoming_hours,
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


def test_wind_hour_keeps_the_direction_gate():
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
    hour = _hour(swell=swell, period=period, wind=wind, dir=wind_dir)
    assert hour_qualifies(hour, "surf", {"facing": 180}, SURF) is expected


def test_day_needs_consecutive_window():
    good, calm = _hour(wind=18), _hour(wind=6)
    scattered = {"hours": [good, calm, good, calm, good, calm]}
    window = {"hours": [calm] + [good] * MIN_WINDOW_HOURS + [calm]}
    assert day_qualifies(scattered, "kitesurf", OPEN, KITE) is False
    assert day_qualifies(window, "kitesurf", OPEN, KITE) is True


def test_day_strength_is_the_best_window_against_the_threshold():
    winds = [14, 14, 14, 26, 26, 26, 14]
    result = day_result({"hours": [_hour(wind=w) for w in winds]}, "kitesurf", OPEN, KITE)
    assert result is not None
    assert result.strength == pytest.approx(2.0)  # 26 kn saturates at 25 kn
    assert result.hours == len(winds)

    waves = [_hour(swell=1.6, period=10, wind=5)] * MIN_WINDOW_HOURS
    surf = day_result({"hours": waves}, "surf", {"facing": 180}, SURF)
    assert surf is not None and surf.strength == pytest.approx(1 + 0.8 / 1.7)


def test_a_giant_swell_counts_no_more_than_a_solid_one():
    big = day_result({"hours": [_hour(swell=5.5, period=14, wind=5)] * 3}, "surf", {"facing": 180}, SURF)
    solid = day_result({"hours": [_hour(swell=2.5, period=12, wind=5)] * 3}, "surf", {"facing": 180}, SURF)
    windy = day_result({"hours": [_hour(wind=25)] * 3}, "kitesurf", OPEN, KITE)
    assert big.strength == solid.strength == windy.strength == pytest.approx(2.0)


def test_hours_already_past_never_count():
    now = datetime(2026, 7, 1, 15, tzinfo=timezone.utc)
    day = {"hours": [
        _hour(wind=20, time=f"2026-07-01T{hour:02d}:00:00+00:00") for hour in range(9, 18)
    ]}
    left = upcoming_hours(day, now)["hours"]
    assert [hour["time"][11:13] for hour in left] == ["15", "16", "17"]


def test_rank_orders_by_summed_strength_then_peak_then_hours():
    a, b, c, d = (uuid.uuid4() for _ in range(4))
    windows = {
        a: SpotWindows(a, "A", {0: DayResult(1.2, 3)}),
        b: SpotWindows(b, "B", {0: DayResult(1.2, 3), 1: DayResult(1.1, 3)}),
        c: SpotWindows(c, "C", {1: DayResult(2.0, 3)}),
        d: SpotWindows(d, "D", {0: DayResult(1.2, 8)}),
    }
    # B: two good days (2.3) beats C's one strong day (2.0).
    assert rank_for(windows, NOW_DAYS) == [b, c, d, a]
    assert rank_for(windows, NEXT_WEEK_DAYS) == []


def test_next_week_needs_only_one_good_day():
    a = uuid.uuid4()
    windows = {a: SpotWindows(a, "A", {7: DayResult(1.0, 3)})}
    assert rank_for(windows, NEXT_WEEK_DAYS) == [a]


# --- API -------------------------------------------------------------------


def _forecast_for(now_wind: dict[str, float], later_wind: dict[str, float]):
    # Tomorrow 09:00 UTC: every hour lies ahead, so none is dropped as past.
    tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
    start = datetime(tomorrow.year, tomorrow.month, tomorrow.day, 9, tzinfo=timezone.utc)

    def series(spot_id, *_args, **_kwargs):
        days = []
        for day in range(10):
            winds = now_wind if day < 2 else later_wind
            # Next week: only one good day (day 5) is enough to qualify.
            wind = winds.get(str(spot_id), 5) if day < 2 or day == 5 else 5
            days.append({
                "date": (start + timedelta(days=day)).date().isoformat(),
                "hours": [
                    {
                        "time": (start + timedelta(days=day, hours=hour)).isoformat(),
                        "wind": wind,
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
    suffix = uuid.uuid4().hex[:8]
    region = Region(
        slug=f"landing-{suffix}", name=f"Landing {suffix}",
        center=from_shape(Point(10.0, 54.0), srid=4326),
    )
    db.add(region)
    db.flush()
    spots = []
    for index in range(5):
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
    # Now: spot 1 blows harder than spot 0, spot 4 too (30 kn) but only now.
    # Later: spot 3 (28 kn) > spots 0+1 (20 kn) > spot 2 (16 kn).
    monkeypatch.setattr(
        "app.live.service.get_forecast_series",
        _forecast_for(
            now_wind={ids[0]: 16, ids[1]: 24, ids[4]: 30},
            later_wind={ids[0]: 20, ids[1]: 20, ids[2]: 16, ids[3]: 28},
        ),
    )
    cache = InMemoryCache()
    app.dependency_overrides[get_cache] = lambda: cache
    app.dependency_overrides[get_om_client] = lambda: object()
    yield region, spots
    app.dependency_overrides.pop(get_cache, None)
    app.dependency_overrides.pop(get_om_client, None)


def _ids(response, spots) -> list[str]:
    assert response.status_code == 200, response.text
    assert response.headers["x-surfwinddata-decision-mode"] == "forecast-threshold"
    assert all("score" not in row and "rating" not in row for row in response.json())
    ours = {str(spot.id) for spot in spots}
    return [row["id"] for row in response.json() if row["id"] in ours]


def test_now_lists_qualifying_spots_strongest_first(landing_catalog):
    _region, spots = landing_catalog
    response = TestClient(app).get(
        "/recommendations", params={"sport": "wing", "surface": "now", "limit": 15},
    )
    assert _ids(response, spots) == [str(spots[4].id), str(spots[1].id), str(spots[0].id)]


def test_next_week_repeats_only_spots_good_in_both_periods(landing_catalog):
    _region, spots = landing_catalog
    response = TestClient(app).get(
        "/recommendations", params={"sport": "wing", "surface": "next_week", "limit": 15},
    )
    week = _ids(response, spots)
    # Spots 0+1 are good now and next week, so they stand in both rows, ranked
    # with the rest strongest first. Spot 4 is good only now: not here.
    assert week[0] == str(spots[3].id)
    assert set(week[1:3]) == {str(spots[0].id), str(spots[1].id)}
    assert week[3:] == [str(spots[2].id)]
