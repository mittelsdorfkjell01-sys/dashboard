"""Queue one bounded nonproduction LiveWind shadow batch without HTTP."""

from __future__ import annotations

import json
import os

from app.config import get_settings
from app.db.session import SessionLocal
from app.weather.live_wind_jobs import enqueue_live_wind_cycle
from scripts.station_capture_worker import validate_capture_environment


def main() -> None:
    settings = get_settings()
    identity = validate_capture_environment(settings, dict(os.environ))
    with SessionLocal() as db:
        result = enqueue_live_wind_cycle(db, settings=settings)
    print(
        json.dumps(
            {
                "status": "ok",
                "identity": identity,
                "result": result,
                "forecast_mutated": False,
                "public_effect": "none",
            },
            sort_keys=True,
            default=str,
        )
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        detail = str(exc) if isinstance(exc, ValueError) else "internal_error"
        print(
            json.dumps(
                {
                    "status": "failed",
                    "error_class": type(exc).__name__,
                    "error": detail,
                    "forecast_mutated": False,
                    "public_effect": "none",
                },
                sort_keys=True,
            )
        )
        raise SystemExit(1) from exc
