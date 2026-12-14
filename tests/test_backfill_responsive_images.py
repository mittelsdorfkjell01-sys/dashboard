"""scripts/backfill_responsive_images.py: classification (pure) and one full
apply + restore round-trip against the test database (DB-gated)."""

from __future__ import annotations

import io

import pytest
from PIL import Image
from sqlalchemy import select

from scripts.backfill_responsive_images import (
    AUDIT_ACTION,
    apply_job,
    classify,
    collect_jobs,
    restore,
    wikimedia_original_url,
    write_backup,
)

THUMB = (
    "https://upload.wikimedia.org/wikipedia/commons/thumb/0/08/"
    "Praia_do_Baleal%2C_Peniche.jpg/960px-Praia_do_Baleal%2C_Peniche.jpg"
)
BLOB = "https://abc.public.blob.vercel-storage.com/spots/x/hero-1.avif"


# --- pure ----------------------------------------------------------------------

def test_classifies_only_what_needs_a_backfill():
    assert classify(BLOB) == "legacy_hosted"
    assert classify("https://abc.public.blob.vercel-storage.com/images/ab/h-responsive-480_768.avif") is None
    assert classify(THUMB) == "wikimedia"
    assert classify("https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b7/A.jpg/960px-A.jpg") == "wikimedia"
    # Unsplash must stay hotlinked; unknown hosts and empty values are left alone.
    assert classify("https://images.unsplash.com/photo-1") is None
    assert classify("https://example.org/a.jpg") is None
    assert classify(None) is None
    # Local-backend paths count as owned.
    assert classify("/media/spots/x/hero.avif", owned=True) == "legacy_hosted"


def test_commons_thumbnail_maps_to_its_original():
    assert wikimedia_original_url(THUMB) == (
        "https://upload.wikimedia.org/wikipedia/commons/0/08/Praia_do_Baleal%2C_Peniche.jpg"
    )
    assert wikimedia_original_url(
        "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b7/A_(1).jpg/960px-A_(1).jpg"
    ) == "https://upload.wikimedia.org/wikipedia/commons/b/b7/A_(1).jpg"
    original = "https://upload.wikimedia.org/wikipedia/commons/a/a3/Praia_de_Lahinch.jpg"
    assert wikimedia_original_url(original) == original


# --- DB round-trip ---------------------------------------------------------------

def _jpeg(width: int = 2400, height: int = 1350) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (30, 90, 140)).save(buffer, "JPEG", quality=90)
    return buffer.getvalue()


@pytest.fixture(scope="module")
def _catalogue(_migrated_db):
    from app.db.session import SessionLocal
    from app.seed.seed import seed
    from tests.conftest import require_db

    require_db()
    db = SessionLocal()
    try:
        seed(db)
    finally:
        db.close()


@pytest.fixture
def commons_spot(_catalogue, db, monkeypatch, tmp_path):
    from app.config import get_settings
    from app.models import Spot

    monkeypatch.setattr(get_settings(), "media_backend", "local", raising=False)
    monkeypatch.setattr(get_settings(), "media_dir", str(tmp_path), raising=False)
    spot = db.scalars(select(Spot).where(Spot.slug == "tarifa-los-lances")).first()
    original = spot.image
    spot.image = {
        "url": THUMB,
        "source": "Wikimedia Commons",
        "license": "CC BY-SA 4.0",
        "credit": "CristianaBPGomes",
        "provider": "wikimedia",
        "delivery": "hotlinked",
        "hero_reel": True,
        "focal": {"x": 40.0, "y": 60.0},
    }
    db.commit()
    try:
        yield spot
    finally:
        db.refresh(spot)
        spot.image = original
        db.commit()


def test_apply_rehosts_a_commons_hero_and_restore_puts_it_back(db, commons_spot, monkeypatch, tmp_path):
    from app.models import SpotAudit

    downloaded: list[str] = []

    def fake_download(url, **_kwargs):
        downloaded.append(url)
        return _jpeg()

    monkeypatch.setattr("app.media.providers.base.download_bytes", fake_download)

    jobs = [job for job in collect_jobs(db) if job.url == THUMB]
    assert len(jobs) == 1 and jobs[0].kind == "wikimedia"
    backup = write_backup(jobs, tmp_path / "backups")

    new_url = apply_job(db, jobs[0], grace_hours=72)
    db.refresh(commons_spot)
    image = commons_spot.image

    # The Commons original is the source, not the 960 px thumbnail.
    assert downloaded == [wikimedia_original_url(THUMB)]
    assert image["url"] == new_url and "-responsive-" in new_url
    assert image.get("delivery", "hosted") == "hosted"  # default is omitted when stored
    assert image["width"] == 2400
    # Rights, focal point and the reel flag survive.
    assert image["credit"] == "CristianaBPGomes"
    assert image["license"] == "CC BY-SA 4.0"
    assert image["provider"] == "wikimedia"
    assert image["hero_reel"] is True
    assert image["focal"] == {"x": 40.0, "y": 60.0}
    assert db.scalar(
        select(SpotAudit).where(SpotAudit.spot_id == commons_spot.id, SpotAudit.action == AUDIT_ACTION)
    ) is not None
    # Already responsive now: a second run finds nothing for this spot.
    assert not [job for job in collect_jobs(db) if job.url in (THUMB, new_url)]

    assert restore(db, backup) == 1
    db.refresh(commons_spot)
    assert commons_spot.image["url"] == THUMB
    assert commons_spot.image["delivery"] == "hotlinked"


def test_a_too_large_original_falls_back_to_the_thumbnail(db, commons_spot, monkeypatch):
    from app.media.providers.base import ProviderError

    def fake_download(url, **_kwargs):
        if "/thumb/" not in url:
            raise ProviderError("file exceeds 60 MB")
        return _jpeg(960, 540)

    monkeypatch.setattr("app.media.providers.base.download_bytes", fake_download)
    job = next(job for job in collect_jobs(db) if job.url == THUMB)

    apply_job(db, job, grace_hours=72)
    db.refresh(commons_spot)

    assert commons_spot.image["width"] == 960
    assert "-responsive-" in commons_spot.image["url"]


def test_a_rate_limited_download_is_retried(monkeypatch):
    from app.media.providers.base import ProviderError
    from scripts.backfill_responsive_images import download_politely

    calls: list[str] = []

    def flaky(url, **_kwargs):
        calls.append(url)
        if len(calls) < 3:
            raise ProviderError(f"{url}: HTTPStatusError: Client error '429 Too Many Requests'")
        return b"ok"

    monkeypatch.setattr("app.media.providers.base.download_bytes", flaky)
    assert download_politely("https://upload.wikimedia.org/x.jpg", wait_seconds=0) == b"ok"
    assert len(calls) == 3

    def gone(url, **_kwargs):
        raise ProviderError(f"{url}: 404 Not Found")

    monkeypatch.setattr("app.media.providers.base.download_bytes", gone)
    with pytest.raises(ProviderError):
        download_politely("https://upload.wikimedia.org/y.jpg", wait_seconds=0)
