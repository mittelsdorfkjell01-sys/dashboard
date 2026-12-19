"""Public reads must not ship heavy JSONB the response never uses.

Neon bills every byte that leaves the database, so ranking reads only the
hourly keys it scores and a plain ``select(Spot)`` leaves the ~137 KB
climatology blob behind.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import uuid

from geoalchemy2 import WKTElement
from sqlalchemy import inspect, select

from app.models import ForecastSnapshot, Region, Spot
from app.recommendations.forecast_data import RANKING_HOUR_KEYS, persisted_forecast_days


def _spot(db) -> Spot:
    suffix = uuid.uuid4().hex[:10]
    region = Region(slug=f"xfer-{suffix}", name="Transfer Fixture", country="DE", status="published")
    db.add(region)
    db.flush()
    spot = Spot(
        slug=f"xfer-{suffix}",
        name="Transfer Fixture",
        region_id=region.id,
        location=WKTElement("POINT(10 54)", srid=4326),
        status="published",
        sports=["kitesurf"],
        water_type=["sea"],
        climatology={"weeks": [{"week": 1}], "weeks_raw": [{"week": 1}]},
    )
    db.add(spot)
    db.flush()
    return spot


def test_ranking_days_keep_only_scored_hour_keys(db):
    try:
        spot = _spot(db)
        now = datetime.now(timezone.utc)
        hour = {key: 1 for key in RANKING_HOUR_KEYS}
        hour.update(time="2030-01-01T10:00:00+00:00", is_day=True)
        heavy = {**hour, "waves": {"primary_swell": {"h": 1}}, "provenance": {"src": "x"}}
        db.add(
            ForecastSnapshot(
                spot_id=spot.id,
                generated_at=now,
                valid_until=now + timedelta(days=10),
                consensus_version="test",
                physics_version="test",
                quality_level="baseline",
                fallback_status="none",
                payload={
                    "days": [
                        {"date": "2030-01-01", "summary": {"k": 1}, "hours": [heavy, heavy]},
                        {"date": "2030-01-02", "hours": []},
                    ]
                },
                active=True,
            )
        )
        db.flush()

        days = persisted_forecast_days(db, [spot.id], now=now)[spot.id]

        assert days == [{"date": "2030-01-01", "summary": {"k": 1}, "hours": [hour, hour]}]
    finally:
        db.rollback()


def test_plain_spot_select_defers_climatology(db):
    try:
        spot = _spot(db)
        db.flush()
        db.expire_all()

        loaded = db.scalar(select(Spot).where(Spot.id == spot.id))

        # The histograms live in spot_climatology now: a plain select never
        # joins or loads that relationship.
        assert "climatology_record" in inspect(loaded).unloaded
        # Still readable on demand inside the session.
        assert loaded.climatology["weeks"] == [{"week": 1}]
    finally:
        db.rollback()
