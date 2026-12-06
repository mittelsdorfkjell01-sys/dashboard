from app.live.weather_contract import Availability, marine_classification, provider_axis_utc, weather_condition
from tests.live_helpers import make_spot


def test_wmo_v1_all_groups_and_unknown():
    expected = {
        0: "clear", 1: "mainly_clear", 2: "partly_cloudy", 3: "overcast",
        45: "fog", 48: "fog", 51: "drizzle", 57: "drizzle", 61: "rain",
        67: "rain", 71: "snow", 77: "snow", 80: "rain_showers", 82: "rain_showers",
        85: "snow_showers", 86: "snow_showers", 95: "thunderstorm", 99: "thunderstorm",
        42: "unknown",
    }
    assert {code: weather_condition(code) for code in expected} == expected


def test_dst_axes_are_strict_for_spring_gap_and_repeated_fall_hour():
    spring = provider_axis_utc(["2026-03-29T01:00", "2026-03-29T03:00"], "Europe/Berlin")
    fall = provider_axis_utc(["2026-10-25T01:00", "2026-10-25T02:00", "2026-10-25T02:00", "2026-10-25T03:00"], "Europe/Berlin")
    assert all(a is not None and b is not None and a < b for a, b in zip(spring, spring[1:]))
    assert all(a is not None and b is not None and a < b for a, b in zip(fall, fall[1:]))
    assert (fall[2] - fall[1]).total_seconds() == 3600


















def test_marine_eligibility_is_conservative_for_inland_and_unknown():
    inland = make_spot()
    inland.water_type = ["lake"]
    unknown = make_spot()
    unknown.water_type = []
    assert marine_classification(inland) is Availability.NOT_APPLICABLE_INLAND
    assert marine_classification(unknown) is Availability.UNKNOWN_LOCATION_TYPE
