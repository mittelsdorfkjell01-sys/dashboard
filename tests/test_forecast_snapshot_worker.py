"""The scheduled snapshot worker drains the due set in bounded cycles."""

from __future__ import annotations

from contextlib import nullcontext

import scripts.forecast_snapshot_worker as worker


def test_drain_runs_until_a_cycle_processes_nothing(monkeypatch):
    monkeypatch.setattr(worker, "SessionLocal", lambda: nullcontext(object()))
    batches = [
        {"enqueue": {"due": 5}, "processed": [{"status": "succeeded"}] * 3},
        {"enqueue": {"due": 2}, "processed": [{"status": "succeeded"}, {"status": "failed"}]},
        {"enqueue": {"due": 0}, "processed": []},
        {"enqueue": {"due": 9}, "processed": [{"status": "succeeded"}]},  # never reached
    ]
    result = worker.drain(lambda _db: batches.pop(0))
    assert result == {
        "status": "degraded", "cycles": 3, "due_at_start": 5, "succeeded": 4, "failed": 1,
    }


def test_drain_stops_at_the_cycle_cap(monkeypatch):
    monkeypatch.setattr(worker, "SessionLocal", lambda: nullcontext(object()))
    result = worker.drain(
        lambda _db: {"enqueue": {"due": 1}, "processed": [{"status": "succeeded"}]},
        max_cycles=4,
    )
    assert result["cycles"] == 4
    assert result["succeeded"] == 4
    assert result["status"] == "ok"
