"""The checked-in capture schedules stay raw-only and fail closed."""

import json
from pathlib import Path
from types import SimpleNamespace


ROOT = Path(__file__).resolve().parents[1]


def test_raw_capture_orders_exact_assets_before_observations_and_has_no_analysis():
    workflow = (ROOT / ".github/workflows/live-wind-capture.yml").read_text(
        encoding="utf-8"
    )
    exact = "python -m scripts.exact_run_worker capture"
    observations = "python -m scripts.station_capture_worker observations"
    assert workflow.index(exact) < workflow.index(observations)
    assert "LIVE_WIND_CAPTURE_ENABLED == 'true'" in workflow
    assert "--require-new-job" in workflow
    for forbidden in (
        "exact_run_worker residuals",
        "live_wind_worker",
        "live_wind_holdouts",
        "LIVE_WIND_ENDPOINT",
    ):
        assert forbidden not in workflow


def test_catalog_and_observation_schedules_are_independent():
    catalog = (ROOT / ".github/workflows/station-catalog.yml").read_text(
        encoding="utf-8"
    )
    capture = (ROOT / ".github/workflows/live-wind-capture.yml").read_text(
        encoding="utf-8"
    )
    assert "LIVE_WIND_CAPTURE_CATALOG_ENABLED == 'true'" in catalog
    assert "station_capture_worker catalog" in catalog
    assert "station_capture_worker observations" not in catalog
    assert "station_capture_worker observations" in capture
    assert "station_capture_worker catalog" not in capture
    assert "secrets.LIVE_WIND_CAPTURE_DATABASE_URL" in catalog
    assert "secrets.LIVE_WIND_CAPTURE_DATABASE_URL" in capture


def test_host_scheduler_is_pinned_locked_and_raw_only():
    script = (ROOT / "scripts/run_station_capture_job.sh").read_text(encoding="utf-8")
    capture_service = (ROOT / "ops/systemd/surfwind-capture.service").read_text(
        encoding="utf-8"
    )
    capture_timer = (ROOT / "ops/systemd/surfwind-capture.timer").read_text(
        encoding="utf-8"
    )
    assert 'git rev-parse HEAD' in script
    assert 'LIVE_WIND_DEPLOYED_COMMIT' in script
    assert script.index("exact_run_worker capture") < script.index(
        "station_capture_worker observations"
    )
    assert "--require-new-job" in script
    assert "station_capture_worker doctor" in script
    assert "/usr/bin/flock --nonblock" in capture_service
    assert "OnCalendar=*-*-* *:03/10:00 UTC" in capture_timer
    for forbidden in (
        "exact_run_worker residuals",
        "live_wind_worker",
        "live_wind_holdouts",
        "forecast",
    ):
        assert forbidden not in script


def test_canary_scheduler_is_pinned_locked_and_keeps_public_forecast_untouched():
    script = (ROOT / "scripts/run_live_wind_canary_job.sh").read_text(
        encoding="utf-8"
    )
    service = (
        ROOT / "ops/systemd/surfwind-live-wind-canary.service"
    ).read_text(encoding="utf-8")
    timer = (
        ROOT / "ops/systemd/surfwind-live-wind-canary.timer"
    ).read_text(encoding="utf-8")

    assert 'git rev-parse HEAD' in script
    assert 'LIVE_WIND_DEPLOYED_COMMIT' in script
    assert 'LIVE_WIND_CANARY_PROBE_SHA256' in script
    assert 'LIVE_WIND_RUNNER_JOB_ID="systemd-canary-' in script
    assert "scripts.live_wind_canary canary-cycle" in script
    assert "scripts.live_wind_canary canary-report" in script
    assert "scripts.live_wind_canary canary-status" in script
    assert "forecast" not in script
    assert "public" not in script

    assert "EnvironmentFile=/etc/surfwind/live-wind-canary.env" in service
    assert "/usr/bin/flock --nonblock" in service
    assert "TimeoutStartSec=930" in service
    assert "OnCalendar=*-*-* *:08/10:00 UTC" in timer
    assert "Persistent=true" in timer


def test_long_running_shadow_scheduler_follows_raw_capture_without_forecast_writes():
    script = (ROOT / "scripts/run_live_wind_shadow_job.sh").read_text(
        encoding="utf-8"
    )
    enqueue = (ROOT / "scripts/live_wind_shadow_enqueue.py").read_text(
        encoding="utf-8"
    )
    service = (
        ROOT / "ops/systemd/surfwind-live-wind-shadow.service"
    ).read_text(encoding="utf-8")
    timer = (
        ROOT / "ops/systemd/surfwind-live-wind-shadow.timer"
    ).read_text(encoding="utf-8")
    doctor_service = (
        ROOT / "ops/systemd/surfwind-live-wind-shadow-doctor.service"
    ).read_text(encoding="utf-8")
    doctor_timer = (
        ROOT / "ops/systemd/surfwind-live-wind-shadow-doctor.timer"
    ).read_text(encoding="utf-8")

    ordered = (
        "scripts.exact_run_preflight",
        "scripts.station_capture_worker status",
        "scripts.exact_run_worker residuals",
        "scripts.live_wind_shadow_enqueue",
        "scripts.live_wind_worker",
        "scripts.live_wind_holdouts build",
        "scripts.live_wind_doctor",
    )
    assert [script.index(command) for command in ordered] == sorted(
        script.index(command) for command in ordered
    )
    assert "exact_run_worker capture" not in script
    assert "station_capture_worker observations" not in script
    assert "forecast" not in script
    assert "enqueue_live_wind_cycle" in enqueue
    assert '"forecast_mutated": False' in enqueue
    assert '"public_effect": "none"' in enqueue

    # Raw capture and analysis share one host lock and therefore cannot race on
    # the exact-run cache or first-receipt evidence.
    assert "EnvironmentFile=/etc/surfwind/live-wind-capture.env" in service
    assert "/run/surfwind-livewind/capture.lock" in service
    assert "After=network-online.target surfwind-capture.service" in service
    assert "run_live_wind_shadow_job.sh cycle" in service
    assert "OnCalendar=*-*-* *:08/10:00 UTC" in timer
    assert "run_live_wind_shadow_job.sh doctor" in doctor_service
    assert "scripts.exact_run_worker status" in script
    assert "scripts.station_capture_worker doctor" in script
    assert "OnCalendar=*-*-* *:01/15:00 UTC" in doctor_timer


def test_shadow_enqueue_validates_nonproduction_identity_before_queueing(
    monkeypatch, capsys
):
    from scripts import live_wind_shadow_enqueue as cli

    calls = []
    settings = SimpleNamespace(live_wind_rollout_stage="shadow")

    class Db:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

    monkeypatch.setattr(cli, "get_settings", lambda: settings)
    monkeypatch.setattr(cli, "SessionLocal", Db)
    monkeypatch.setattr(
        cli,
        "validate_capture_environment",
        lambda actual, environ: calls.append((actual, environ))
        or {"environment_id": "surfwind_staging_eu", "public_effect": "none"},
    )
    monkeypatch.setattr(
        cli,
        "enqueue_live_wind_cycle",
        lambda db, settings: {"enqueued": 2, "public_effect": "none"},
    )

    cli.main()

    output = json.loads(capsys.readouterr().out)
    assert calls and calls[0][0] is settings
    assert output["result"]["enqueued"] == 2
    assert output["forecast_mutated"] is False
    assert output["public_effect"] == "none"
