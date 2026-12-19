from __future__ import annotations

import scripts.maintenance_retention as maintenance


def test_drain_repeats_until_a_short_batch():
    calls = iter([{"a": 10, "b": 0}, {"a": 10, "b": 3}, {"a": 4, "b": 0}])
    totals = maintenance._drain(lambda: next(calls), batch_size=10)
    assert totals == {"a": 24, "b": 3}


def test_drain_is_bounded(monkeypatch):
    monkeypatch.setattr(maintenance, "MAX_ROUNDS", 3)
    counter = {"n": 0}

    def full():
        counter["n"] += 1
        return {"a": 10}

    assert maintenance._drain(full, batch_size=10) == {"a": 30}
    assert counter["n"] == 3


def test_one_failing_rule_does_not_stop_the_others(monkeypatch):
    def boom(*args, **kwargs):
        raise RuntimeError("db gone")

    monkeypatch.setattr(maintenance, "prune_forecast_samples", boom)
    report = maintenance.run()
    assert report["status"] == "failed"
    assert "RuntimeError" in report["forecast_samples"]["error"]
    assert "forecast_snapshots" in report["operational_history"]
    assert "personal_data_rows" in report["personal_data"]
    assert "cache_entries_removed" in report["media_cache"]


def test_size_report_lists_schemas_and_top_tables(db):
    report = maintenance.table_sizes(limit=3)
    assert {"public", "research", "ops"} <= set(report["schemas"])
    assert len(report["top_tables"]) == 3
    assert all("." in row["table"] for row in report["top_tables"])
