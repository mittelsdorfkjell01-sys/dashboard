"""Development capture workflows stay bounded, shadow-only and fail closed."""

from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def test_hosted_station_workflows_are_manual_and_need_no_database_secret():
    observations = (ROOT / ".github/workflows/weather-observation-import.yml").read_text(
        encoding="utf-8"
    )
    catalog = (
        ROOT / ".github/workflows/weather-station-catalog-refresh.yml"
    ).read_text(encoding="utf-8")

    assert "runs-on: ubuntu-latest" in observations
    assert "runs-on: ubuntu-latest" in catalog
    for workflow in (observations, catalog):
        assert "workflow_dispatch" in workflow
        assert "schedule:" not in workflow
        assert "cron:" not in workflow
    assert "WEATHER_OBSERVATION_IMPORT_ENABLED == 'true'" in observations
    assert "WEATHER_STATION_CATALOG_ENABLED == 'true'" in catalog
    assert "/cron/observations" in observations
    assert "/cron/station-catalog" in catalog
    assert "jq -e" in observations
    assert '(.errors // 0) == 0' in observations
    assert "jq -e" in catalog
    assert '.providers[]?.status' in catalog
    for workflow in (observations, catalog):
        assert "secrets.WEATHER_SHADOW_CRON_SECRET" in workflow
        assert "DATABASE_URL" not in workflow
        assert "REDIS_URL" not in workflow
        assert "self-hosted" not in workflow
        assert "exact_run_worker" not in workflow
        assert "live_wind_worker" not in workflow
        assert "forecast" not in workflow.casefold()


def test_weather_verification_is_manual_and_fail_closed():
    workflow = (ROOT / ".github/workflows/weather-verification.yml").read_text(
        encoding="utf-8"
    )
    assert "workflow_dispatch" in workflow
    assert "schedule:" not in workflow
    assert "cron:" not in workflow
    assert "WEATHER_VERIFICATION_ENABLED == 'true'" in workflow
    assert "secrets.WEATHER_SHADOW_CRON_SECRET" in workflow
    assert "/cron/verification" in workflow
    assert "forecast_sample_retention" in workflow
    assert "DATABASE_URL" not in workflow


def test_hosted_exact_point_capture_uses_ephemeral_grib_and_persistent_database():
    workflow = (ROOT / ".github/workflows/live-wind-exact-points.yml").read_text(
        encoding="utf-8"
    )
    assert "runs-on: ubuntu-latest" in workflow
    assert "workflow_dispatch" in workflow
    assert "schedule:" not in workflow
    assert "LIVE_WIND_POINT_CAPTURE_ENABLED" in workflow
    assert "LIVE_WIND_POINT_DATABASE_URL" in workflow
    assert "RUNNER_TEMP" in workflow
    assert "${{ runner.temp }}" not in workflow
    assert 'cache_dir="$RUNNER_TEMP/live-wind-exact"' in workflow
    assert '>> "$GITHUB_ENV"' in workflow
    assert "self-hosted" not in workflow
    assert "exact_run_worker capture" in workflow
    assert "exact_run_worker residuals" not in workflow
    assert "forecast" not in workflow.casefold()
