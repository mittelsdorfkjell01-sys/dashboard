"""Per-model wind on forecast hours (Daten page model picker, 2026-12-28)."""

from __future__ import annotations

from app.schemas.live import ForecastHour


def test_forecast_hour_keeps_valid_wind_models():
    hour = ForecastHour.model_validate({
        "time": "2026-12-28T12:00:00+00:00",
        "wind_models": {"icon_d2": 14.2, "ecmwf_ifs": 11.0, "ncep_gfs_global": 9.5},
    })
    assert hour.wind_models == {"icon_d2": 14.2, "ecmwf_ifs": 11.0, "ncep_gfs_global": 9.5}
    assert hour.data_issues == []


def test_forecast_hour_drops_invalid_wind_model_entries():
    hour = ForecastHour.model_validate({
        "time": "2026-12-28T12:00:00+00:00",
        "wind_models": {"icon_d2": 14.2, "ecmwf_ifs": -1, "gfs": float("nan"), "icon_global": 10.0},
    })
    assert hour.wind_models == {"icon_d2": 14.2, "icon_global": 10.0}
    assert "wind_models:invalid" in hour.data_issues


def test_forecast_hour_needs_two_models_to_compare():
    hour = ForecastHour.model_validate({
        "time": "2026-12-28T12:00:00+00:00",
        "wind_models": {"icon_d2": 14.2, "gfs": None},
    })
    assert hour.wind_models is None
    assert ForecastHour.model_validate({"time": "2026-12-28T12:00:00+00:00", "wind_models": "x"}).wind_models is None
