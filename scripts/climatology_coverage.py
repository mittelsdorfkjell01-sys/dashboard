"""Read-only weekly climatology coverage / Abdeckung der Wochen-Klimatologie.

python -m scripts.climatology_coverage [--json]
"""

import argparse
import json
from collections import defaultdict

from sqlalchemy import literal_column, select, text

from app.db.session import SessionLocal
from app.models import Spot, SpotClimatology, SpotSeasonIndex
from app.scoring.params import get_params
from app.scoring.season_index import (
    params_md5,
    profile_key,
    scoring_keys,
    standard_profiles,
)

STATUSES = ("published", "draft")


def coverage(db, *, spot_id=None):
    c, i = SpotClimatology, SpotSeasonIndex
    scope = [Spot.status.in_(STATUSES)]
    if spot_id is not None:
        scope.append(Spot.id == spot_id)
    spots = db.execute(
        select(
            Spot.id,
            Spot.slug,
            Spot.status,
            Spot.variant_conditions,
            c.spot_id.is_not(None).label("has_row"),
            literal_column(
                "CASE WHEN jsonb_typeof(spot_climatology.data->'weeks') = 'array' "
                "THEN jsonb_array_length(spot_climatology.data->'weeks') > 0 ELSE false END"
            ).label("ready"),
        )
        .outerjoin(c, c.spot_id == Spot.id)
        .where(*scope)
        .order_by(Spot.slug)
    ).all()
    # Read only provenance and profile keys. Neither weekly arrays nor histograms leave Postgres.
    fresh = defaultdict(set)
    for row in db.execute(
        select(i.spot_id, i.scoring_key, i.profile_key, i.params_md5)
        .join(Spot, Spot.id == i.spot_id)
        .join(c, c.spot_id == i.spot_id)
        .where(
            *scope,
            i.spot_inputs_md5 == Spot.season_inputs_md5,
            i.climatology_md5 == c.data_md5,
        )
    ):
        fresh[row.spot_id, row.scoring_key, row.params_md5].add(row.profile_key)

    totals = {
        status: {"spots": 0, "climatology": 0, "ready": 0, "keys": {}}
        for status in STATUSES
    }
    required = {}
    missing = []
    for spot in spots:
        counts = totals[spot.status]
        counts["spots"] += 1
        counts["climatology"] += int(spot.has_row)
        counts["ready"] += int(spot.ready)
        gaps = []
        for key, sport in scoring_keys(spot).items():
            if sport not in required:
                params = get_params(sport, db)
                required[sport] = (
                    params_md5(params),
                    {profile_key(p) for p in standard_profiles(db, sport, params)},
                )
            fingerprint, profiles = required[sport]
            target = counts["keys"].setdefault(key, {"expected": 0, "fresh": 0})
            target["expected"] += 1
            if spot.ready and profiles <= fresh.get((spot.id, key, fingerprint), set()):
                target["fresh"] += 1
            else:
                gaps.append(key)
        if not spot.ready or gaps:
            missing.append(
                {
                    "id": str(spot.id),
                    "slug": spot.slug,
                    "status": spot.status,
                    "needs_climatology": not spot.ready,
                    "missing_keys": gaps,
                }
            )
    return {"statuses": totals, "missing": missing}


def report():
    with SessionLocal() as db:
        db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        return coverage(db)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    data = report()
    if args.json:
        print(json.dumps(data, indent=2))
        return
    print("Status       Spots  Klima/Climate  Wochen/Weeks")
    for status, counts in data["statuses"].items():
        print(
            f"{status:10} {counts['spots']:7} {counts['climatology']:13} {counts['ready']:13}"
        )
        for key, summary in sorted(counts["keys"].items()):
            print(f"  {key:26} {summary['fresh']}/{summary['expected']} frisch/fresh")
    for row in data["missing"]:
        print(
            row["status"],
            row["id"],
            row["slug"],
            "ERA5" if row["needs_climatology"] else "",
            *row["missing_keys"],
        )


if __name__ == "__main__":
    main()
