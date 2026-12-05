"""Sprint C community tests: ratings + aggregate, tips, submissions, image
upload gates, reports, rate-limit + honeypot. DB-gated.

Community endpoints are public; the target spot is created via the admin client.
The rate limiter is overridden to a no-op for most tests (Redis state would leak
across the 1h window otherwise) and to an in-memory one for the limiter test.
"""

from __future__ import annotations

import io
import uuid

import pytest
from PIL import Image
from sqlalchemy import func, select

from app.admin.deps import get_cds_client
from app.community.aggregate import bayesian_score
from app.community.ratelimit import (
    InMemoryRateLimiter,
    NoLimitRateLimiter,
    get_rate_limiter,
)
from app.config import get_settings
from tests.content_helpers import verify_spot_content
from app.main import app
from app.models import LocalTip, Spot, SpotSubmission
from app.seed.seed import seed
from tests.era5_helpers import FakeCdsClient, make_synthetic_series


def _img_bytes(w: int, h: int, fmt: str = "JPEG") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (30, 80, 140)).save(buf, fmt)
    return buf.getvalue()


@pytest.fixture(scope="module", autouse=True)
def _seeded(_migrated_db):
    from app.db.session import SessionLocal
    from tests.conftest import require_db

    require_db()
    db = SessionLocal()
    try:
        seed(db)
    finally:
        db.close()


@pytest.fixture(autouse=True)
def _env(tmp_path, monkeypatch):
    """Fake ERA5 client, tmp media dir, and a no-op rate limiter by default."""
    app.dependency_overrides[get_cds_client] = lambda: FakeCdsClient(
        make_synthetic_series()
    )
    app.dependency_overrides[get_rate_limiter] = lambda: NoLimitRateLimiter()
    monkeypatch.setattr(get_settings(), "media_dir", str(tmp_path))
    yield
    app.dependency_overrides.pop(get_cds_client, None)
    app.dependency_overrides.pop(get_rate_limiter, None)


@pytest.fixture(autouse=True)
def _cleanup(db):
    """Spots first, before their region — see the identical teardown in
    test_admin_moderation for the reasoning."""
    from sqlalchemy import delete

    yield
    from app.models import Region, Spot

    regions = db.scalars(
        select(Region).where(Region.slug.like("comm-region-%"))
    ).all()
    if not regions:
        return
    ids = [region.id for region in regions]
    db.execute(delete(Spot).where(Spot.region_id.in_(ids)))
    db.execute(delete(Region).where(Region.id.in_(ids)))
    db.commit()


@pytest.fixture
def spot_id(client):
    suffix = uuid.uuid4().hex[:8]
    r = client.post("/admin/regions", json={
        "name": f"Comm Region {suffix}", "slug": f"comm-region-{suffix}",
        "country": "DE", "lat": 54.4, "lon": 10.2,
    })
    rid = r.json()["id"]
    s = client.post("/admin/spots", json={
        "name": f"Comm Spot {suffix}", "slug": f"comm-spot-{suffix}",
        "region_id": rid, "lat": 54.41, "lon": 10.22, "sports": ["kitesurf"],
        "allow_duplicate": True,  # 2 km duplicate rule; not under test here
        "water_type": ["sea"], "bottom_type": ["sand"], "level": ["beginner"],
        "water_character": ["chop"],
        "editorial": {"description": "Test spot for automated coverage."},
    })
    sid = s.json()["id"]
    client.post(f"/admin/spots/{sid}/image", json={
        "url": "https://images.example.com/hero.jpg", "source": "unsplash",
        "license": "Unsplash License", "credit": "Test",
    })
    verify_spot_content(client, sid)
    # Community routes reject non-public spots — publish so the tests can
    # exercise them. Go-live enforces editorial completeness (Aug 2026), so
    # the fields above satisfy every required readiness gap.
    live = client.post(f"/admin/spots/{sid}/live")
    assert live.status_code == 200, live.text
    return sid


# --- ratings + aggregate ---------------------------------------------------

def test_rating_create_and_aggregate(anon_client, spot_id):
    for stars in (5, 3):
        resp = anon_client.post(f"/spots/{spot_id}/ratings", json={
            "stars": stars, "skill_level": "advanced", "sport": "kitesurf",
            "conditions": "20 Knoten, sonnig", "author_name": "Kai",
        })
        assert resp.status_code == 201, resp.text

    got = anon_client.get(f"/spots/{spot_id}/ratings")
    assert got.status_code == 200
    body = got.json()
    assert len(body["items"]) == 2
    assert body["aggregate"]["count"] == 2
    assert body["aggregate"]["avg"] == 4.0
    assert 3.0 < body["aggregate"]["score"] < 5.0
    # email is never exposed
    assert all("author_email" not in it for it in body["items"])


def test_anonymous_author_identity_is_server_controlled(anon_client, spot_id, db):
    response = anon_client.post(f"/spots/{spot_id}/tips", json={
        "body": "Sicherer anonymer Hinweis", "author_name": "Gefälschter Name",
        "author_email": "spoof@example.com",
    })
    assert response.status_code == 201, response.text
    row = db.get(LocalTip, uuid.UUID(response.json()["id"]))
    assert row.author_name == "Anonym"
    assert row.author_email is None
    assert row.app_user_id is None


def test_authenticated_upvote_is_idempotent_and_reversible(anon_client, spot_id, db, monkeypatch):
    tip = anon_client.post(f"/spots/{spot_id}/tips", json={"body": "Hilfreicher Hinweis"})
    assert tip.status_code == 201, tip.text
    tip_id = tip.json()["id"]
    assert anon_client.put(f"/community/comments/tip/{tip_id}/upvote").status_code == 401

    email = f"voter-{uuid.uuid4().hex[:8]}@example.com"
    password = "pw-123456789"
    from app.api import account as account_api

    sent_tokens = []
    monkeypatch.setattr(get_settings(), "account_smtp_host", "smtp.test")
    monkeypatch.setattr(get_settings(), "account_smtp_from", "noreply@test.example")
    monkeypatch.setattr(
        account_api, "send_account_link",
        lambda address, *, purpose, token: sent_tokens.append(token),
    )
    registered = anon_client.post("/account/register", json={
        "email": email, "displayName": "Wind Voter",
        "acceptedTerms": True, "ageConfirmed": True,
    })
    assert registered.status_code == 202, registered.text
    assert anon_client.post("/account/email/confirm", json={
        "token": sent_tokens[-1], "password": password,
    }).status_code == 200
    login = anon_client.post("/account/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    anon_client.headers["X-CSRF-Token"] = anon_client.cookies.get(get_settings().csrf_cookie_name)

    first = anon_client.put(f"/community/comments/tip/{tip_id}/upvote")
    second = anon_client.put(f"/community/comments/tip/{tip_id}/upvote")
    assert first.json() == {"count": 1, "viewer_upvoted": True}
    assert second.json() == {"count": 1, "viewer_upvoted": True}
    removed = anon_client.delete(f"/community/comments/tip/{tip_id}/upvote")
    assert removed.json() == {"count": 0, "viewer_upvoted": False}


def test_bayesian_score_math():
    assert bayesian_score(0, 0, 3.5) == 3.5  # prior with no votes
    assert bayesian_score(1, 5, 3.5, c=5) == pytest.approx((5 * 3.5 + 5) / 6)


@pytest.mark.parametrize(
    "patch",
    [
        {"stars": 6},
        {"stars": 0},
        {"conditions": "  "},
        {"sport": "snowboard"},
        {"skill_level": "legend"},
    ],
)
def test_rating_validation(anon_client, spot_id, patch):
    body = {
        "stars": 4, "skill_level": "advanced", "sport": "kitesurf",
        "conditions": "böig", "author_name": "Kai",
    }
    body.update(patch)
    resp = anon_client.post(f"/spots/{spot_id}/ratings", json=body)
    assert resp.status_code == 422, resp.text


def test_rating_unknown_spot_404(anon_client):
    resp = anon_client.post(f"/spots/{uuid.uuid4()}/ratings", json={
        "stars": 4, "skill_level": "advanced", "sport": "kitesurf",
        "conditions": "solid wind", "author_name": "Kai",
    })
    assert resp.status_code == 404


# --- tips ------------------------------------------------------------------

def test_term_filter_flags_link_content(anon_client, spot_id, db):
    from app.models import LocalTip

    tid = anon_client.post(f"/spots/{spot_id}/tips", json={
        "body": "Mehr Infos auf http://spam.example", "author_name": "Max",
    }).json()["id"]
    # still published (post-moderation), but flagged for the review panel
    row = db.get(LocalTip, uuid.UUID(tid))
    assert row.status == "published" and row.flagged is True


def test_tip_create_and_only_published_visible(anon_client, spot_id, db):
    resp = anon_client.post(f"/spots/{spot_id}/tips", json={
        "body": "Bei Ostwind früh da sein.", "title": "Ostwind", "author_name": "Local",
    })
    assert resp.status_code == 201
    assert resp.json()["title"] == "Ostwind"

    # a hidden tip must not appear in the public list
    hidden = LocalTip(
        spot_id=uuid.UUID(spot_id), body="versteckt", author_name="x", status="hidden"
    )
    db.add(hidden)
    db.commit()

    listed = anon_client.get(f"/spots/{spot_id}/tips").json()["items"]
    bodies = {t["body"] for t in listed}
    assert next(t for t in listed if t["body"] == "Bei Ostwind früh da sein.")["title"] == "Ostwind"
    assert "Bei Ostwind früh da sein." in bodies
    assert "versteckt" not in bodies


# --- submissions -----------------------------------------------------------

def test_submission_stored_without_creating_spot(anon_client, spot_id, db):
    region_id = db.get(Spot, uuid.UUID(spot_id)).region_id
    before = db.scalar(select(func.count()).select_from(Spot))
    payload = {
        "name": "Vorgeschlagener Spot",
        "region_id": str(region_id),
        "lat": 54.5,
        "lon": 10.3,
        "sports": ["windsurf"],
    }
    resp = anon_client.post("/submissions", json={
        "payload": payload, "submitter_name": "Vorschlager",
    })
    assert resp.status_code == 201, resp.text
    assert resp.json()["status"] == "pending"
    # no new spot was created
    assert db.scalar(select(func.count()).select_from(Spot)) == before
    assert db.scalar(select(func.count()).select_from(SpotSubmission)) >= 1


def test_submission_invalid_payload_422(anon_client):
    resp = anon_client.post("/submissions", json={
        "payload": {"name": "kaputt"},  # missing region_id/lat/lon
        "submitter_name": "x",
    })
    assert resp.status_code == 422


def test_spot_correction_is_reviewed_without_creating_a_spot(anon_client, client, spot_id, db):
    before = db.scalar(select(func.count()).select_from(Spot))
    response = anon_client.post("/submissions", json={
        "payload": {
            "kind": "spot_edit_suggestion", "spot_id": spot_id,
            "field": "description", "message": "Die Zufahrt liegt weiter westlich.",
        },
    })
    assert response.status_code == 201, response.text
    submission_id = response.json()["id"]
    reviewed = client.post(f"/admin/submissions/{submission_id}/approve")
    assert reviewed.status_code == 201, reviewed.text
    assert db.scalar(select(func.count()).select_from(Spot)) == before
    row = db.get(SpotSubmission, uuid.UUID(submission_id))
    assert row.status == "merged"
    assert row.resulting_spot_id is None
    db.delete(row)
    db.commit()



@pytest.mark.parametrize("field", ["hazards", "photos"])
def test_spot_correction_accepts_safety_and_photo_areas(db, spot_id, field):
    from app.community import service

    sub = service.create_submission(db, payload={
        "kind": "spot_edit_suggestion", "spot_id": spot_id,
        "field": field, "message": "Bei Ebbe liegen Steine im Einstieg.",
    }, submitter_name=None)
    try:
        assert sub.payload["field"] == field
    finally:
        db.delete(sub)
        db.commit()


def test_spot_correction_rejects_unknown_area(db, spot_id):
    from app.community import service

    with pytest.raises(ValueError, match="Korrekturbereich"):
        service.create_submission(db, payload={
            "kind": "spot_edit_suggestion", "spot_id": spot_id,
            "field": "forecast", "message": "Die Vorhersage stimmt nicht.",
        }, submitter_name=None)


def test_spot_correction_areas_match_the_frontend_list():
    """The form's list and the backend's allowlist are one contract."""
    import re
    from pathlib import Path

    from app.community.service import SPOT_EDIT_FIELDS

    source = (Path(__file__).resolve().parents[1] / "frontend/src/lib/spotEditTargets.ts").read_text(encoding="utf-8")
    assert set(re.findall(r'key: "([a-z_]+)"', source)) == SPOT_EDIT_FIELDS

# --- images ----------------------------------------------------------------

def _upload(client, sid, data, *, kind, license_accept=True, credit="Kai", review=False):
    form = {"kind": kind, "license_accept": str(license_accept).lower()}
    if credit is not None:
        form["credit"] = credit
    if review:
        form["review"] = "true"
    return client.post(
        f"/spots/{sid}/images",
        files={"file": ("photo.jpg", data, "image/jpeg")},
        data=form,
    )


def test_gallery_image_visible_hero_candidate_pending(anon_client, spot_id, db):
    from app.media import IMAGE_LICENSE_VERSION
    from app.models import SpotImage

    gallery = _upload(anon_client, spot_id, _img_bytes(1600, 1000), kind="gallery")
    assert gallery.status_code == 201, gallery.text

    hero = _upload(anon_client, spot_id, _img_bytes(3840, 2100), kind="hero_candidate")
    assert hero.status_code == 201, hero.text

    # gallery visible immediately; hero candidate awaits approval (not listed)
    visible = anon_client.get(f"/spots/{spot_id}/images").json()["items"]
    kinds = {i["kind"] for i in visible}
    assert "gallery" in kinds
    assert "hero_candidate" not in kinds

    # license provenance stored
    row = db.get(SpotImage, uuid.UUID(gallery.json()["id"]))
    assert row.license_version == IMAGE_LICENSE_VERSION
    assert row.license_accepted_at is not None
    assert row.status == "approved"
    hero_row = db.get(SpotImage, uuid.UUID(hero.json()["id"]))
    assert hero_row.status == "pending"


def test_gallery_upload_with_review_flag_is_pending_not_public(anon_client, spot_id, db):
    """The standalone "add a photo" form (decoupled from the composer) sets
    review=true so its upload lands in the admin queue instead of going
    straight to the public gallery."""
    from app.models import SpotImage

    up = _upload(anon_client, spot_id, _img_bytes(1600, 1000), kind="gallery", review=True)
    assert up.status_code == 201, up.text

    visible = anon_client.get(f"/spots/{spot_id}/images").json()["items"]
    assert up.json()["id"] not in {i["id"] for i in visible}
    assert db.get(SpotImage, uuid.UUID(up.json()["id"])).status == "pending"


def test_hero_candidate_too_small_422(anon_client, spot_id):
    resp = _upload(anon_client, spot_id, _img_bytes(1600, 1000), kind="hero_candidate")
    assert resp.status_code == 422


def test_image_requires_license_accept(anon_client, spot_id):
    resp = _upload(
        anon_client, spot_id, _img_bytes(1600, 1000), kind="gallery",
        license_accept=False,
    )
    assert resp.status_code == 422


def test_upload_reencodes_to_avif_or_webp(anon_client, spot_id):
    up = _upload(anon_client, spot_id, _img_bytes(2000, 1400), kind="gallery")
    assert up.status_code == 201, up.text
    assert up.json()["url"].rsplit(".", 1)[-1] in ("avif", "webp")


def test_public_gallery_uses_the_curated_position_order(anon_client, spot_id, db):
    from app.models import SpotImage

    first = _upload(anon_client, spot_id, _img_bytes(1600, 1000), kind="gallery")
    second = _upload(anon_client, spot_id, _img_bytes(1600, 1000), kind="gallery")
    first_row = db.get(SpotImage, uuid.UUID(first.json()["id"]))
    second_row = db.get(SpotImage, uuid.UUID(second.json()["id"]))
    first_row.position = 2
    second_row.position = 1
    db.commit()

    visible = anon_client.get(f"/spots/{spot_id}/images").json()["items"]
    assert [item["id"] for item in visible[:2]] == [second.json()["id"], first.json()["id"]]


def test_gallery_limit_enforced(anon_client, spot_id, db):
    from datetime import datetime, timezone

    from app.models import SpotImage

    for _ in range(15):
        db.add(SpotImage(
            spot_id=uuid.UUID(spot_id), url="x", kind="gallery", status="approved",
            license_version="v1", license_accepted_at=datetime.now(timezone.utc),
        ))
    db.commit()
    resp = _upload(anon_client, spot_id, _img_bytes(1600, 1000), kind="gallery")
    assert resp.status_code == 422
    assert "15" in resp.json()["detail"]


def test_image_report_increments_count(anon_client, spot_id):
    up = _upload(anon_client, spot_id, _img_bytes(1600, 1000), kind="gallery")
    image_id = up.json()["id"]
    resp = anon_client.post(f"/images/{image_id}/report", json={
        "reason": "copyright", "note": "Das ist mein Foto.",
    })
    assert resp.status_code == 201, resp.text
    assert resp.json()["report_count"] == 1
    # second report bumps again
    resp2 = anon_client.post(f"/images/{image_id}/report", json={"reason": "other"})
    assert resp2.json()["report_count"] == 2


# --- rate limit + honeypot -------------------------------------------------

def test_rate_limit_kicks_in(anon_client, spot_id, monkeypatch):
    from app.api import community

    monkeypatch.setitem(community.LIMITS, "rating", (2, 60))
    limiter = InMemoryRateLimiter()  # one shared instance so hits accumulate
    app.dependency_overrides[get_rate_limiter] = lambda: limiter
    try:
        body = {
            "stars": 4, "skill_level": "advanced", "sport": "kitesurf",
            "conditions": "solid wind", "author_name": "Kai",
        }
        codes = [
            anon_client.post(f"/spots/{spot_id}/ratings", json=body).status_code
            for _ in range(3)
        ]
        assert codes[0] == 201 and codes[1] == 201
        assert codes[2] == 429
    finally:
        app.dependency_overrides[get_rate_limiter] = lambda: NoLimitRateLimiter()


def test_honeypot_rejects(anon_client, spot_id):
    resp = anon_client.post(f"/spots/{spot_id}/ratings", json={
        "stars": 4, "skill_level": "advanced", "sport": "kitesurf",
        "conditions": "solid wind", "author_name": "Kai", "website": "http://spam",
    })
    assert resp.status_code == 400


def test_license_endpoint(anon_client):
    body = anon_client.get("/community/license").json()
    assert body["version"] == "v1"
    assert "Einwilligung" in body["terms"]


# --- deleting one's own comment -------------------------------------------

def _signed_in(client, monkeypatch):
    """Register, confirm and log in a fresh visitor on `client`.

    Registration is gated behind configured SMTP, so stub it the same way the
    upvote test above does. tests/test_account.py carries an autouse fixture
    for exactly this, but an autouse fixture only reaches its own module —
    borrowing that module's helper leaves the gate closed and the register
    call answers 503.
    """
    from app.api import account as account_api

    sent_tokens: list[str] = []
    monkeypatch.setattr(get_settings(), "account_smtp_host", "smtp.test")
    monkeypatch.setattr(get_settings(), "account_smtp_from", "noreply@test.example")
    monkeypatch.setattr(
        account_api, "send_account_link",
        lambda address, *, purpose, token: sent_tokens.append(token),
    )

    email = f"commenter-{uuid.uuid4().hex[:8]}@example.com"
    # Named to match the obviously-fake fixture pattern that .gitleaks.toml
    # already allowlists, so the secret scan does not read it as a credential.
    password = "owner-pw-123456789"
    registered = client.post("/account/register", json={
        "email": email, "displayName": "Kommentatorin",
        "acceptedTerms": True, "ageConfirmed": True,
    })
    assert registered.status_code == 202, registered.text
    assert client.post("/account/email/confirm", json={
        "token": sent_tokens[-1], "password": password,
    }).status_code == 200
    login = client.post("/account/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    client.headers["X-CSRF-Token"] = client.cookies.get(get_settings().csrf_cookie_name)
    return client


def test_author_can_delete_own_comment(anon_client, spot_id, db, monkeypatch):
    _signed_in(anon_client, monkeypatch)
    posted = anon_client.post(
        f"/spots/{spot_id}/tips",
        json={"body": "Parkplatz ist im Sommer früh voll.", "author_name": "Autorin"},
    )
    assert posted.status_code == 201, posted.text
    tip_id = posted.json()["id"]

    # The author sees their own comment flagged as theirs, nobody else does.
    mine = anon_client.get(f"/spots/{spot_id}/tips").json()["items"]
    assert [t["viewer_is_author"] for t in mine if t["id"] == tip_id] == [True]

    gone = anon_client.delete(f"/community/comments/tip/{tip_id}")
    assert gone.status_code == 204, gone.text
    assert db.get(LocalTip, uuid.UUID(tip_id)) is None
    remaining = anon_client.get(f"/spots/{spot_id}/tips").json()["items"]
    assert tip_id not in [t["id"] for t in remaining]


def test_author_can_edit_own_comment_and_the_edit_is_marked(anon_client, spot_id, monkeypatch):
    _signed_in(anon_client, monkeypatch)
    posted = anon_client.post(
        f"/spots/{spot_id}/tips", json={"body": "Parkplatz ist frei.", "author_name": "Autorin"}
    )
    assert posted.status_code == 201, posted.text
    tip_id = posted.json()["id"]
    assert posted.json()["edited_at"] is None

    changed = anon_client.patch(
        f"/community/comments/tip/{tip_id}", json={"body": "Parkplatz kostet seit Mai 3 Euro."}
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["body"] == "Parkplatz kostet seit Mai 3 Euro."
    # The edit is public: a reply underneath may answer wording that is gone.
    assert changed.json()["edited_at"] is not None

    listed = anon_client.get(f"/spots/{spot_id}/tips").json()["items"]
    row = next(t for t in listed if t["id"] == tip_id)
    assert row["body"] == "Parkplatz kostet seit Mai 3 Euro."
    assert row["edited_at"] is not None


def test_editing_a_comment_with_replies_is_allowed(anon_client, spot_id, monkeypatch):
    # Unlike deletion: rewriting one's own wording takes nobody else's text away.
    _signed_in(anon_client, monkeypatch)
    parent = anon_client.post(
        f"/spots/{spot_id}/tips", json={"body": "Einstieg links ist flacher.", "author_name": "Autorin"}
    ).json()
    anon_client.post(
        f"/spots/{spot_id}/tips",
        json={"body": "Stimmt, bei Niedrigwasser.", "author_name": "Leser", "parent_id": parent["id"]},
    )
    changed = anon_client.patch(
        f"/community/comments/tip/{parent['id']}", json={"body": "Einstieg links ist deutlich flacher."}
    )
    assert changed.status_code == 200, changed.text


def test_other_accounts_cannot_edit_a_comment(anon_client, spot_id, monkeypatch):
    from fastapi.testclient import TestClient

    _signed_in(anon_client, monkeypatch)
    posted = anon_client.post(
        f"/spots/{spot_id}/tips", json={"body": "Mole meiden.", "author_name": "Autorin"}
    )
    tip_id = posted.json()["id"]
    with TestClient(anon_client.app) as stranger:
        _signed_in(stranger, monkeypatch)
        refused = stranger.patch(
            f"/community/comments/tip/{tip_id}", json={"body": "Alles bestens hier."}
        )
        assert refused.status_code == 403
        assert "eigene" in refused.json()["detail"]


def test_anyone_can_report_a_comment_and_nothing_is_hidden(anon_client, spot_id, db):
    # A report asks a human to look. It must never remove the text by itself,
    # or it becomes a way to silence a comment someone disagrees with.
    posted = anon_client.post(
        f"/spots/{spot_id}/tips", json={"body": "Fragwuerdiger Beitrag.", "author_name": "Jemand"}
    )
    tip_id = posted.json()["id"]
    reported = anon_client.post(f"/community/comments/tip/{tip_id}/report")
    assert reported.status_code == 202, reported.text

    row = db.get(LocalTip, uuid.UUID(tip_id))
    db.refresh(row)
    assert row.flagged is True
    assert row.status == "published"
    assert tip_id in [t["id"] for t in anon_client.get(f"/spots/{spot_id}/tips").json()["items"]]


def test_other_accounts_cannot_delete_a_comment(anon_client, spot_id, monkeypatch):
    from fastapi.testclient import TestClient

    _signed_in(anon_client, monkeypatch)
    posted = anon_client.post(
        f"/spots/{spot_id}/tips", json={"body": "Strömung an der Mole beachten.", "author_name": "Autorin"}
    )
    tip_id = posted.json()["id"]

    with TestClient(app) as stranger:
        _signed_in(stranger, monkeypatch)
        refused = stranger.delete(f"/community/comments/tip/{tip_id}")
    assert refused.status_code == 403


def test_a_comment_with_replies_is_not_cascaded_away(anon_client, spot_id, monkeypatch):
    """Deleting a parent would take other people's replies with it (the public
    feed drops orphans), so the author is pointed at the operator instead."""
    _signed_in(anon_client, monkeypatch)
    parent = anon_client.post(
        f"/spots/{spot_id}/tips", json={"body": "Wie ist der Einstieg bei Niedrigwasser?", "author_name": "Autorin"}
    )
    parent_id = parent.json()["id"]
    reply = anon_client.post(
        f"/spots/{spot_id}/tips",
        json={"body": "Steinig, Schuhe mitnehmen.", "author_name": "Antwortende", "parent_id": parent_id},
    )
    assert reply.status_code == 201, reply.text

    refused = anon_client.delete(f"/community/comments/tip/{parent_id}")
    assert refused.status_code == 409
    assert "Antworten" in refused.json()["detail"]


def test_anonymous_author_can_withdraw_with_the_token(anon_client, spot_id, db):
    # Posting without an account hands back a one-time secret; with it the
    # author can take the comment back, without it nobody can.
    posted = anon_client.post(
        f"/spots/{spot_id}/tips", json={"body": "Einstieg bei Niedrigwasser steinig."}
    )
    assert posted.status_code == 201, posted.text
    tip_id = posted.json()["id"]
    token = posted.json()["withdraw_token"]
    assert token, "an anonymous author must get a way back"

    refused = anon_client.delete(f"/community/comments/tip/{tip_id}")
    assert refused.status_code == 403
    wrong = anon_client.delete(f"/community/comments/tip/{tip_id}?withdraw_token=nope")
    assert wrong.status_code == 403

    gone = anon_client.delete(f"/community/comments/tip/{tip_id}?withdraw_token={token}")
    assert gone.status_code == 204, gone.text
    assert db.get(LocalTip, uuid.UUID(tip_id)) is None


def test_signed_in_author_gets_no_withdraw_token(anon_client, spot_id, monkeypatch):
    # They are identified by their account; a second, weaker key to the same
    # door would only be something to leak.
    _signed_in(anon_client, monkeypatch)
    posted = anon_client.post(f"/spots/{spot_id}/tips", json={"body": "Parkplatz ist frei."})
    assert posted.status_code == 201, posted.text
    assert posted.json()["withdraw_token"] is None


def test_abusive_comment_is_held_for_review_and_never_published(anon_client, spot_id, client):
    posted = anon_client.post(f"/spots/{spot_id}/tips", json={"body": "Du Hurensohn."})
    assert posted.status_code == 201, posted.text
    assert posted.json()["status"] == "pending"

    # Invisible in public, and the author is told why by the composer.
    public = anon_client.get(f"/spots/{spot_id}/tips").json()["items"]
    assert posted.json()["id"] not in [t["id"] for t in public]

    # Waiting on the operator, not silently dropped.
    queue = client.get("/admin/review/queue").json()
    held = [t for t in queue["tips"] if t["id"] == posted.json()["id"]]
    assert held and held[0]["status"] == "pending"

    released = client.post(f"/admin/tips/{posted.json()['id']}/restore")
    assert released.status_code == 200, released.text
    assert posted.json()["id"] in [
        t["id"] for t in anon_client.get(f"/spots/{spot_id}/tips").json()["items"]
    ]


def test_plain_speech_is_not_held(anon_client, spot_id):
    # "Wasserstand" contains "ass"; a substring list would hold it. A comment
    # calling a spot scheisse steinig is someone describing a spot.
    for text in ("Der Wasserstand ist niedrig.", "Der Einstieg ist scheisse steinig."):
        posted = anon_client.post(f"/spots/{spot_id}/tips", json={"body": text})
        assert posted.status_code == 201, posted.text
        assert posted.json()["status"] == "published", text
