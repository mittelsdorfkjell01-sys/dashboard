"""Refresh the persisted spot forecasts for the complete published catalogue.

The public read paths (landing rows "Aktuelle Topspots" / "Für nächste Woche
vormerken", spot forecast fallbacks) only read active forecast snapshots and
never call a weather provider on the request path. Something has to publish
those snapshots: since the Vercel crons were removed (2026-10-16) nothing did,
so every snapshot went stale and the landing rows emptied (2026-12-12).

This worker runs the existing bounded refresh cycle repeatedly until the due
set is drained: each cycle enqueues every due spot (idempotent) and processes
one ``forecast_job_batch_size`` batch. Afterwards it prunes inactive snapshots
older than ``SNAPSHOT_KEEP_DAYS`` (about 50 kB each; four runs a day for the
whole catalogue would otherwise grow by ~10 MB a day on the free Neon plan).

Scheduled by .github/workflows/forecast-refresh.yml.
"""

from __future__ import annotations

import json
import math
from typing import Callable

from app.db.session import SessionLocal

# The cycle cap follows the catalogue: every due spot needs one slot in a
# ``forecast_job_batch_size`` batch, plus headroom for retries. It still bounds
# one run if a provider keeps failing (~800 spots at launch = ~280 cycles).
MIN_CYCLES = 60
MAX_CYCLES = 600
SNAPSHOT_KEEP_DAYS = 2
# Two provider requests per spot: room for ~2,500 spots in the single enqueue.
ENQUEUE_REQUEST_BUDGET = 5000


def cycle_cap(due: int, batch_size: int) -> int:
    """Enough cycles for every due spot, with 10 % headroom for retries."""
    needed = math.ceil(max(due, 0) * 1.1 / max(batch_size, 1)) + 5
    return max(MIN_CYCLES, min(MAX_CYCLES, needed))


def drain(
    run_cycle: Callable[[object], dict],
    *,
    max_cycles: int | None = None,
    batch_size: int = 3,
) -> dict:
    """Run refresh cycles until one processes nothing (or the cap is hit)."""
    succeeded = failed = cycles = 0
    first_due: int | None = None
    cap = max_cycles or MIN_CYCLES
    cycles = 0
    while cycles < cap:
        cycles += 1
        with SessionLocal() as db:
            report = run_cycle(db)
        if first_due is None:
            first_due = int((report.get("enqueue") or {}).get("due") or 0)
            if max_cycles is None:
                cap = cycle_cap(first_due, batch_size)
        processed = report.get("processed") or []
        if not processed:
            break
        for item in processed:
            if item.get("status") == "failed":
                failed += 1
            else:
                succeeded += 1
    return {
        "status": "ok" if failed == 0 else "degraded",
        "cycles": cycles,
        "due_at_start": first_due or 0,
        "succeeded": succeeded,
        "failed": failed,
    }


def prune() -> dict:
    from app.config import get_settings
    from app.db.retention import prune_operational_history

    settings = get_settings()
    with SessionLocal() as db:
        return prune_operational_history(
            db,
            snapshot_days=SNAPSHOT_KEEP_DAYS,
            job_days=settings.forecast_job_retention_days,
            failed_job_days=settings.forecast_failed_job_retention_days,
            recommendation_days=settings.recommendation_log_retention_days,
            live_wind_job_days=settings.live_wind_job_retention_days,
            live_wind_failed_job_days=settings.live_wind_failed_job_retention_days,
            batch_size=settings.operational_retention_batch_size,
        )


def main() -> dict:
    from app.forecast.refresh_worker import run_refresh_cycle

    from app.config import get_settings

    settings = get_settings()
    first = True

    def cycle(db) -> dict:
        # Enqueue every due spot once (two provider requests each), then only
        # process: the plan is not re-read on every cycle.
        nonlocal first
        enqueue, first = first, False
        return run_refresh_cycle(
            db, enqueue=enqueue, request_budget=ENQUEUE_REQUEST_BUDGET,
        )

    result = drain(cycle, batch_size=settings.forecast_job_batch_size)
    result["pruned"] = prune()
    print(json.dumps(result))
    # A few provider failures are retried on the next run; only a run that
    # published nothing while work was due is an error worth a red run.
    if result["failed"] and not result["succeeded"]:
        raise SystemExit(1)
    return result


if __name__ == "__main__":
    main()
