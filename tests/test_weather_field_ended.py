from datetime import datetime, timedelta, timezone

from app.api.weather_fields import field_has_ended

NOW = datetime(2026, 12, 28, 21, tzinfo=timezone.utc)


def test_a_field_ends_an_hour_after_its_last_hour():
    assert field_has_ended([datetime(2026, 11, 19, tzinfo=timezone.utc)], NOW)
    assert field_has_ended([], NOW)
    assert not field_has_ended([NOW - timedelta(minutes=30)], NOW)
    assert not field_has_ended([NOW - timedelta(days=1), NOW + timedelta(days=2)], NOW)
