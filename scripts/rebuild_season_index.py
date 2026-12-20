"""Rebuild stale season-index rows (or all of them with ``--all``).

ORM writes already rebuild their spot on commit (app.models.season_events).
This catches the rest: raw-SQL writes, a changed scoring-params row, and the
initial fill after migration 0106. Safe to run any time; it only replaces
derived rows.

    python -m scripts.rebuild_season_index          # stale spots only
    python -m scripts.rebuild_season_index --all    # every spot with climatology
"""

from __future__ import annotations

import argparse
import json
import time
import uuid

from sqlalchemy import select

from app.db.session import SessionLocal


def main(argv: list[str] | None = None) -> dict:
    parser = argparse.ArgumentParser(description=__doc__)
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--spot-id", action="append", type=uuid.UUID, help="only this spot / nur dieser Spot")
    scope.add_argument("--all", action="store_true", help="rebuild every spot with climatology")
    args = parser.parse_args(argv)

    from app.models import SpotClimatology
    from app.scoring.season_index import rebuild, stale_spot_ids

    started = time.perf_counter()
    with SessionLocal() as db:
        if args.spot_id:
            ids = args.spot_id
        elif args.all:
            ids = list(db.scalars(select(SpotClimatology.spot_id)))
        else:
            ids = stale_spot_ids(db)
        result = rebuild(db, ids)
    result["seconds"] = round(time.perf_counter() - started, 1)
    print(json.dumps(result))
    return result


if __name__ == "__main__":
    main()
