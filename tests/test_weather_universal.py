from pathlib import Path

import pytest
from geoalchemy2.shape import from_shape
from shapely.geometry import Point

from app.live.cache import InMemoryCache
from app.live.service import InvalidSpotCoordinates, get_live_conditions
from app.weather.profiles import resolve_weather_profile
from tests.live_helpers import FakeDB, FakeOpenMeteoClient, make_spot


def test_new_spot_without_profile_immediately_gets_coordinates_weather():
    spot = make_spot()
    client = FakeOpenMeteoClient(data_days=11)
    current = get_live_conditions(spot.id, db=FakeDB(spot), client=client, cache=InMemoryCache())
    assert current["quality_tier"] == "coordinates"


def test_availability_does_not_depend_on_process_registry_or_profile():
    spot = make_spot()
    for _ in range(2):
        result = get_live_conditions(spot.id, db=FakeDB(spot), client=FakeOpenMeteoClient(), cache=InMemoryCache())
        assert result["current"]["wind"] is not None


def test_invalid_coordinates_never_call_provider():
    spot = make_spot()
    spot.location = from_shape(Point(float("nan"), 54), srid=4326)
    client = FakeOpenMeteoClient()
    with pytest.raises(InvalidSpotCoordinates):
        get_live_conditions(spot.id, db=FakeDB(spot), client=client, cache=InMemoryCache())
    assert client.forecast_calls == 0 and client.marine_calls == 0




def test_incomplete_and_advanced_profiles_degrade_to_safe_coastal_or_coordinates():
    incomplete = type("P", (), {"active": True, "quality_tier": "coastal", "timezone": None, "elevation_m": 2, "coastal_normal_deg": 270})()
    assert resolve_weather_profile(incomplete) is None
    advanced = type("P", (), {"active": True, "quality_tier": "advanced", "timezone": "Europe/Berlin", "elevation_m": 2, "coastal_normal_deg": 270})()
    resolved = resolve_weather_profile(advanced)
    assert resolved is not None and resolved.quality_tier == "coastal" and not resolved.sectors


def test_resolver_surfaces_only_enabled_sectors_even_without_coastal_metadata():
    enabled = type("S", (), {"enabled": True})()
    disabled = type("S", (), {"enabled": False})()
    profile = type("P", (), {
        "active": True,
        "quality_tier": "coordinates",
        "timezone": None,
        "elevation_m": None,
        "coastal_normal_deg": None,
        "reviewed_at": None,
        "sectors": [disabled, enabled],
    })()

    resolved = resolve_weather_profile(profile)

    assert resolved is not None
    assert resolved.quality_tier == "coordinates"
    assert resolved.sectors == (enabled,)


def test_resolver_ignores_neutral_wind_climatology_direction_rows():
    direction_window = type("S", (), {
        "enabled": True,
        "note": "Windklimatologie V3",
    })()
    profile = type("P", (), {
        "active": True,
        "quality_tier": "coordinates",
        "sectors": [direction_window],
    })()

    assert resolve_weather_profile(profile) is None




def test_pilot_configuration_is_not_imported_by_productive_weather_code():
    """Productive weather code must never read the pilot spot list.

    The settings module is exempt: it may name the list as the default path for
    the shadow-validation subsystem, which *is* the pilot mechanism. Everything
    else reaches it through that setting, never through the file name — so a
    module naming the file directly is the violation this guards against.
    """
    root = Path(__file__).resolve().parents[1] / "app"
    offenders = sorted(
        path.relative_to(root).as_posix()
        for path in root.rglob("*.py")
        if path.name != "config.py"
        and "weather-pilot-spots" in path.read_text(encoding="utf-8")
    )
    assert offenders == [], f"productive weather code names the pilot list: {offenders}"
