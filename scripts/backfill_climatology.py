"""Repair coverage gaps / Fehlende Spot-Klimatologie und Saisonindizes nachrechnen.

python -m scripts.backfill_climatology --dry-run --limit 5
python -m scripts.backfill_climatology --limit 5
"""

import argparse
import time
import uuid

from app.db.session import SessionLocal
from app.era5.batch import process_spot, retrying_http
from app.era5.openmeteo import OpenMeteoHistoryClient
from app.models import Spot
from app.scoring.season_index import rebuild
from scripts.climatology_coverage import coverage, report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--limit", type=int)
    parser.add_argument(
        "--after", default="", help="resume after spot slug / nach Slug fortsetzen"
    )
    parser.add_argument(
        "--sleep",
        type=float,
        default=3,
        help="pause between requests per spot / Pause je Spot",
    )
    args = parser.parse_args()
    if (args.limit is not None and args.limit < 1) or args.sleep < 0:
        parser.error("limit >= 1, sleep >= 0")
    rows = [r for r in report()["missing"] if r["slug"] > args.after][: args.limit]
    client = OpenMeteoHistoryClient(http=retrying_http())
    failures = 0
    for row in rows:
        print(
            row["slug"],
            "ERA5 + Index" if row["needs_climatology"] else "Index",
            flush=True,
        )
        if args.dry_run:
            continue
        with SessionLocal() as db:
            sid = uuid.UUID(row["id"])
            try:
                spot = db.get(Spot, sid)
                if not spot or spot.status not in ("published", "draft"):
                    continue
                if row["needs_climatology"]:
                    outcome, detail = process_spot(
                        db, spot, client=client, years=20, force=False
                    )
                    if outcome == "fail":
                        raise RuntimeError(detail)
                    # The normal ORM commit hook has usually built the complete index.
                    if not coverage(db, spot_id=sid)["missing"]:
                        continue
                # Same targeted builder as rebuild_season_index --spot-id.
                result = rebuild(db, [sid])
                if not result["rows"]:
                    raise ValueError("Keine Indexzeilen / no index rows")
            except Exception as exc:
                db.rollback()
                failures += 1
                print(f"{row['slug']} fehlgeschlagen/failed: {exc}", flush=True)
            finally:
                if row["needs_climatology"]:
                    time.sleep(args.sleep)
    return int(bool(failures))


if __name__ == "__main__":
    raise SystemExit(main())
