"""Long leads keep a 3-hour grid; short leads stay hourly (P5-C)."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from geoalchemy2 import WKTElement

from app.models import Region, Spot, WeatherForecastSample, WeatherStation
from app.weather.verification import LONG_LEAD_HOURS, lead_bucket, store_forecast_samples


def test_long_leads_are_thinned_short_leads_stay_hourly(db):
    suffix = uuid.uuid4().hex[:8]
    region = Region(slug=f"thin-{suffix}", name=f"Thin {suffix}",
                    normalized_name=f"thin {suffix}", country="DE", status="published")
    db.add(region)
    db.flush()
    spot = Spot(slug=f"thin-spot-{suffix}", name=f"Thin Spot {suffix}",
                normalized_name=f"thin spot {suffix}", region_id=region.id,
                location=WKTElement("POINT(13.4 52.5)", srid=4326),
                sports=["kitesurf"], water_type=["sea"], status="published")
    db.add(spot)
    db.flush()
    db.add(WeatherStation(spot_id=spot.id, provider="dwd", provider_station_id=f"t{suffix}",
                          name="Ref", latitude=52.5, longitude=13.4, active=True,
                          approved=True, representativeness_status="passed"))
    db.flush()

    issued = datetime(2026, 12, 1, 0, tzinfo=timezone.utc)
    hours = 240
    times = [(issued + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(hours)]
    raw = {"timezone": "UTC", "hourly": {
        "time": times,
        "wind_speed_10m": [5.0] * hours,
        "wind_direction_10m": [270.0] * hours,
        "wind_gusts_10m": [7.0] * hours,
    }}
    store_forecast_samples(db, spot.id, raw, ["icon_seamless"], issued)
    leads = sorted(db.scalars(
        WeatherForecastSample.__table__.select()
        .with_only_columns(WeatherForecastSample.lead_hours)
        .where(WeatherForecastSample.spot_id == spot.id)
    ).all())
    short = [h for h in leads if h <= LONG_LEAD_HOURS]
    long_ = [h for h in leads if h > LONG_LEAD_HOURS]
    assert short == list(range(LONG_LEAD_HOURS + 1))
    assert long_ and all(h % 3 == 0 for h in long_)
    # every lead bucket is still populated
    assert {lead_bucket(h) for h in leads} == {"0-48h", "49-120h", "121-240h"}
    assert len(leads) < hours * 0.6
    db.rollback()
