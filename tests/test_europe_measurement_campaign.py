from datetime import datetime, timezone

from app.weather.europe_campaign import load_campaign, select_balanced_stations
from app.weather.providers.common import ObservationStation
from app.weather.observation_worker import sync_campaign_stations


def test_campaign_is_exactly_three_weeks_and_shadow_only():
    campaign = load_campaign()
    assert (campaign.ends_at - campaign.starts_at).days == 21
    assert campaign.mode == "shadow"
    assert campaign.public_effect == "none"
    assert campaign.freshness_limit_minutes == 180
    assert campaign.expected_interval_minutes == 30
    assert campaign.missed_interval_limit == 2
    assert campaign.station_limit == 64
    assert campaign.phase(campaign.starts_at) == "active"
    assert campaign.phase(campaign.ends_at) == "ended"


def test_balanced_station_selection_does_not_fill_one_grid_cell_first():
    stations = [
        ObservationStation(
            provider="eumetnet_esoh",
            station_id=f"a-{index}",
            name="dense",
            latitude=50.1,
            longitude=8.1,
        )
        for index in range(5)
    ] + [
        ObservationStation(
            provider="eumetnet_esoh",
            station_id="b-0",
            name="remote",
            latitude=60.1,
            longitude=20.1,
        )
    ]
    selected = select_balanced_stations(
        stations, bounds=(29.0, 72.0, -30.0, 45.0), limit=2
    )
    assert {item.station_id for item in selected} == {"a-0", "b-0"}


def test_campaign_station_is_persisted_without_a_spot_and_never_approved(db):
    from sqlalchemy import select
    from app.models import WeatherStation

    campaign = load_campaign()
    station = ObservationStation(
        provider="eumetnet_esoh",
        station_id="0-20000-0-test-campaign",
        name="Campaign fixture",
        latitude=48.0,
        longitude=2.0,
        wigos_id="0-20000-0-test-campaign",
        measurement_height_m=10.0,
        country_code="FR",
        station_type="Land (fixed)",
        license="CC BY 4.0",
        provenance={"source": "fixture", "typical_interval_minutes": 10},
        sensor_metadata={"esoh_wind": {
            "speed_parameter": "wind_speed:10.0:mean:PT10M",
            "direction_parameter": "wind_from_direction:10.0:mean:PT10M",
            "gust_parameter": None,
            "method": "mean",
            "period": "PT10M",
            "period_seconds": 600,
        }},
        source_url="https://example.invalid/station",
        raw_payload={"id": "0-20000-0-test-campaign"},
        received_at=datetime(2026, 10, 12, 15, 0, tzinfo=timezone.utc),
    )
    try:
        report = sync_campaign_stations(
            db, [station], campaign_key=campaign.campaign_id, dry_run=False
        )
        stored = db.scalar(select(WeatherStation).where(
            WeatherStation.campaign_key == campaign.campaign_id,
            WeatherStation.provider_station_id == station.station_id,
        ))
        assert report["persisted"] == 1
        assert stored is not None and stored.spot_id is None
        assert not stored.approved and not stored.residual_approved
        assert stored.physical_station_group == f"wigos:{station.wigos_id}"
        assert stored.correlation_group is not None
        assert stored.identity_review_status == "unreviewed"
        assert stored.representativeness_status == "provisional"
        assert stored.blocked  # the new metadata epoch still requires review
    finally:
        stored = db.scalar(select(WeatherStation).where(
            WeatherStation.campaign_key == campaign.campaign_id,
            WeatherStation.provider_station_id == station.station_id,
        ))
        if stored is not None:
            db.delete(stored)
            db.commit()
