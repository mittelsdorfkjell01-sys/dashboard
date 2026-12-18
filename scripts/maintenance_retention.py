"""Daily retention: run every existing pruning rule, independent of workers.

The rules already lived in code, but each one was only called from a worker
that may not run (the forecast worker is paused by the Neon transfer guard,
``cleanup_personal_data`` had no schedule at all). This entry point calls them
all, plus the media cache sweep, drains each one in bounded batches and
reports a JSON summary. Deleting rows costs next to no egress, so it deliberately runs without the transfer
guard.

Weather-field runs are not pruned here: their retention deletes objects in
the field storage too and stays with ``wave-field-publish``, which holds the
storage credentials.
"""

from __future__ import annotations

import json
from pathlib import Path
import sys
from typing import Callable

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import text

from app.config import get_settings
from app.db.retention import prune_operational_history
from app.db.session import SessionLocal
from app.weather.verification import prune_forecast_samples

# One call deletes at most one batch per table; a backlog drains over several
# calls. The cap keeps a daily run bounded even after a long outage.
MAX_ROUNDS = 50


def _drain(step: Callable[[], dict[str, int]], batch_size: int) -> dict[str, int]:
    totals: dict[str, int] = {}
    for _ in range(MAX_ROUNDS):
        counts = step()
        for key, value in counts.items():
            totals[key] = totals.get(key, 0) + value
        if max(counts.values(), default=0) < batch_size:
            break
    return totals


def table_sizes(limit: int = 10) -> dict:
    """Largest tables and per-schema totals (bytes, incl. indexes and TOAST)."""
    with SessionLocal() as db:
        rows = db.execute(
            text(
                "SELECT n.nspname, c.relname, pg_total_relation_size(c.oid) "
                "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE c.relkind IN ('r', 'p') "
                "AND n.nspname IN ('public', 'research', 'ops') "
                "ORDER BY 3 DESC"
            )
        ).all()
    schemas: dict[str, int] = {}
    for schema, _table, size in rows:
        schemas[schema] = schemas.get(schema, 0) + int(size)
    return {
        "schemas": schemas,
        "top_tables": [
            {"table": f"{schema}.{table}", "bytes": int(size)}
            for schema, table, size in rows[:limit]
        ],
    }


def run() -> dict:
    settings = get_settings()
    report: dict[str, object] = {}
    failed = False

    def operational() -> dict[str, int]:
        with SessionLocal() as db:
            return prune_operational_history(
                db,
                snapshot_days=settings.forecast_snapshot_retention_days,
                job_days=settings.forecast_job_retention_days,
                failed_job_days=settings.forecast_failed_job_retention_days,
                recommendation_days=settings.recommendation_log_retention_days,
                live_wind_job_days=settings.live_wind_job_retention_days,
                live_wind_failed_job_days=settings.live_wind_failed_job_retention_days,
                batch_size=settings.operational_retention_batch_size,
            )

    def samples() -> dict[str, int]:
        with SessionLocal() as db:
            result = prune_forecast_samples(
                db,
                retention_days=settings.weather_forecast_sample_retention_days,
                batch_size=settings.weather_forecast_sample_retention_batch_size,
            )
        return {"weather_forecast_samples": int(result["deleted"])}

    def personal() -> dict[str, int]:
        from scripts.cleanup_personal_data import run as cleanup_personal_data

        return {"personal_data_rows": cleanup_personal_data()}

    def media() -> dict[str, int]:
        from app.media.budget import sweep_expired

        with SessionLocal() as db:
            return sweep_expired(db)

    steps: list[tuple[str, Callable[[], dict[str, int]], int | None]] = [
        ("operational_history", operational, settings.operational_retention_batch_size),
        ("forecast_samples", samples, settings.weather_forecast_sample_retention_batch_size),
        ("personal_data", personal, None),
        ("media_cache", media, None),
    ]
    for name, step, batch_size in steps:
        try:
            report[name] = _drain(step, batch_size) if batch_size else step()
        except Exception as exc:  # one failing rule must not block the others
            failed = True
            report[name] = {"error": f"{type(exc).__name__}: {exc}"}
    try:
        report["sizes"] = table_sizes()
    except Exception as exc:  # reporting only; never fails the run
        report["sizes"] = {"error": f"{type(exc).__name__}: {exc}"}
    report["status"] = "failed" if failed else "ok"
    return report


def main() -> int:
    report = run()
    print(json.dumps(report, indent=2, sort_keys=True))
    return 1 if report["status"] != "ok" else 0


if __name__ == "__main__":
    raise SystemExit(main())
