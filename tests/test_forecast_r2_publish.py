"""A published snapshot reaches R2 exactly as the API serves it, with the
landing runs stored beside it (2026-12-25: forecasts off the Neon read path)."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient
from geoalchemy2 import WKTElement

from app.forecast import r2_summary
from app.forecast.publisher import enqueue, run_job
from app.live.cache import InMemoryCache
from app.live.deps import get_cache
from app.main import app
from app.models import ForecastSnapshot, Region, Spot
from tests.live_helpers import FakeOpenMeteoClient


def test_publish_writes_the_api_document_to_r2_and_stores_landing_runs(db, monkeypatch):
    suffix = uuid.uuid4().hex[:8]
    region = Region(slug=f"r2-{suffix}", name=f"R2 {suffix}", normalized_name=f"r2 {suffix}",
                    country="FR", status="published")
    db.add(region)
    db.flush()
    spot = Spot(slug=f"r2-spot-{suffix}", name=f"R2 Spot {suffix}", normalized_name=f"r2 spot {suffix}",
                region_id=region.id, location=WKTElement("POINT(-1.44 43.66)", srid=4326),
                sports=["kitesurf", "surf"], water_type=["sea"], status="published", facing=270)
    db.add(spot)
    db.commit()

    uploads = {}
    monkeypatch.setenv("FORECAST_R2_BUCKET", "bucket")
    monkeypatch.setattr(r2_summary, "publish_summary", lambda *a, **k: None)
    monkeypatch.setattr(
        r2_summary, "publish_forecast",
        lambda bucket, document, spot_id, generated, valid_until: uploads.setdefault(str(spot_id), document),
    )
    cache = InMemoryCache()
    job = enqueue(db, spot.id)
    done = run_job(db, job.id, client=FakeOpenMeteoClient(data_days=11), cache=cache)
    assert done.status == "succeeded", done.error

    snapshot = db.query(ForecastSnapshot).filter_by(spot_id=spot.id, active=True).one()
    landing = snapshot.internal["landing"]
    assert landing["v"] == 1 and landing["inputs"] == spot.season_inputs_md5
    assert set(landing["params"]) == {"kitesurf", "surf"}

    app.dependency_overrides[get_cache] = lambda: cache
    try:
        served = TestClient(app).get(f"/spots/{spot.id}/forecast")
    finally:
        app.dependency_overrides.pop(get_cache, None)
    assert served.status_code == 200, served.text
    assert uploads[str(spot.id)] == served.json()
