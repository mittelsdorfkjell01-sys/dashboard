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


def test_cycle_cap_follows_the_catalogue():
    assert worker.cycle_cap(0, 3) == worker.MIN_CYCLES
    # 800 spots in batches of three: every spot gets a slot plus 10 % headroom.
    assert worker.cycle_cap(800, 3) == 299  # ceil(880 / 3) + 5
    assert worker.cycle_cap(100_000, 3) == worker.MAX_CYCLES


def test_drain_raises_its_cap_from_the_first_due_count(monkeypatch):
    monkeypatch.setattr(worker, "SessionLocal", lambda: nullcontext(object()))
    calls = []

    def cycle(_db):
        calls.append(1)
        return {"enqueue": {"due": 300}, "processed": [{"status": "succeeded"}]}

    result = worker.drain(cycle, batch_size=3)
    assert result["cycles"] == worker.cycle_cap(300, 3) > worker.MIN_CYCLES


def test_main_enqueues_only_in_the_first_cycle(monkeypatch):
    monkeypatch.setattr(worker, "SessionLocal", lambda: nullcontext(object()))
    monkeypatch.setattr(worker, "prune", lambda: {})
    seen = []

    def fake_cycle(_db, *, enqueue, request_budget):
        seen.append((enqueue, request_budget))
        return {"enqueue": {"due": 2} if enqueue else None,
                "processed": [{"status": "succeeded"}] if len(seen) < 3 else []}

    monkeypatch.setattr("app.forecast.refresh_worker.run_refresh_cycle", fake_cycle)
    worker.main()
    assert seen == [(True, worker.ENQUEUE_REQUEST_BUDGET), (False, worker.ENQUEUE_REQUEST_BUDGET),
                    (False, worker.ENQUEUE_REQUEST_BUDGET)]
