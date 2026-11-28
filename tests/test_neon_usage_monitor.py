import pytest

from scripts import neon_usage_monitor as monitor


@pytest.mark.parametrize(
    ("percent", "result", "annotation"),
    [(59, 0, None), (60, 0, "60%"), (75, 0, "75%"), (85, 1, "85%")],
)
def test_usage_alerts(monkeypatch, capsys, percent, result, annotation):
    monkeypatch.setenv("NEON_PROJECT_ID", "production")
    monkeypatch.setenv("NEON_API_KEY", "test-key")
    monkeypatch.setenv("NEON_BUDGET_DATA_TRANSFER_BYTES", "1000000000")
    monkeypatch.setattr(
        monitor,
        "fetch_project",
        lambda *_: {
            "data_transfer_bytes": percent * 10_000_000,
            "compute_time_seconds": 0,
            "synthetic_storage_size": 0,
        },
    )
    assert monitor.main() == result
    output = capsys.readouterr().out
    assert ("::" in output) == bool(annotation)
    if annotation:
        assert f"at {annotation} or above" in output


def test_missing_metric_is_visible_and_other_metrics_are_reported(monkeypatch, capsys):
    monkeypatch.setenv("NEON_PROJECT_ID", "production")
    monkeypatch.setenv("NEON_API_KEY", "test-key")
    monkeypatch.setattr(
        monitor, "fetch_project", lambda *_: {"data_transfer_bytes": 0, "compute_time_seconds": 0}
    )
    assert monitor.main() == 1
    output = capsys.readouterr().out
    assert "DB transfer (GB): 0.000" in output
    assert "Project storage incl. history (GB): unavailable" in output
