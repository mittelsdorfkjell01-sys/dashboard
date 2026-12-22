"""Public account tests: sign-up, session, profile, favourites, proposals, and
the admin/app token separation. DB-gated (touches app_users / favorites).
"""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import get_settings
from app.main import app
from app.models import AppUser, Favorite, FavoriteList, Region, Spot, SpotSubmission
from app.api import account as account_api

ACCT_COOKIE = get_settings().app_auth_cookie_name
MAIL_OUTBOX: list[tuple[str, str, str]] = []


@pytest.fixture(autouse=True)
def _account_mail(monkeypatch):
    MAIL_OUTBOX.clear()
    settings = get_settings()
    monkeypatch.setattr(settings, "account_smtp_host", "smtp.test")
    monkeypatch.setattr(settings, "account_smtp_from", "noreply@test.example")
    monkeypatch.setattr(
        account_api, "send_account_link",
        lambda address, *, purpose, token: MAIL_OUTBOX.append((address, purpose, token)),
    )
    monkeypatch.setattr(account_api, "send_account_notice", lambda *args, **kwargs: None)


def _register(c: TestClient, email: str | None = None, pw: str = "pw-123456789") -> dict:
    email = email or f"visitor-{uuid.uuid4().hex[:8]}@example.com"
    resp = c.post(
        "/account/register",
        json={
            "email": email,
            "displayName": "Test Visitor",
            "acceptedTerms": True,
            "ageConfirmed": True,
        },
    )
    assert resp.status_code == 202, resp.text
    assert MAIL_OUTBOX[-1][1] == "verify"
    confirm = c.post("/account/email/confirm", json={
        "token": MAIL_OUTBOX[-1][2], "password": pw,
    })
    assert confirm.status_code == 200, confirm.text
    login = c.post("/account/login", json={"email": email, "password": pw})
    assert login.status_code == 200, login.text
    c.headers["X-CSRF-Token"] = c.cookies.get(get_settings().csrf_cookie_name)
    return {"email": email, "password": pw, "body": login.json(), "client": c}


@pytest.fixture
def acct(anon_client):
    """A freshly-registered, logged-in visitor on a clean client."""
    return _register(anon_client)


@pytest.fixture
def spot_id(client):
    """A real published-able spot to favourite, via the admin client."""
    suffix = uuid.uuid4().hex[:8]
    rid = client.post("/admin/regions", json={
        "name": f"Acct Region {suffix}", "slug": f"acct-region-{suffix}",
        "country": "DE", "lat": 54.4, "lon": 10.2,
    }).json()["id"]
    return client.post("/admin/spots", json={
        "name": f"Acct Spot {suffix}", "slug": f"acct-spot-{suffix}",
        "region_id": rid, "lat": 54.41, "lon": 10.22, "sports": ["kitesurf"],
    }).json()["id"]


@pytest.fixture(autouse=True)
def _cleanup(db):
    """Spots first, before the region — see the identical fix in
    test_admin_moderation for why."""
    from sqlalchemy import delete

    yield
    from app.models import Region, Spot

    regions = db.scalars(
        select(Region).where(Region.slug.like("acct-region-%"))
    ).all()
    if not regions:
        return
    ids = [region.id for region in regions]
    db.execute(delete(Spot).where(Spot.region_id.in_(ids)))
    db.execute(delete(Region).where(Region.id.in_(ids)))
    db.commit()


# --- registration / session ------------------------------------------------

def test_register_then_login_returns_account(acct):
    body = acct["body"]
    assert body["email"] == acct["email"]
    assert body["displayName"] == "Test Visitor"
    assert body["id"] and body["createdAt"]
    assert acct["client"].cookies.get(ACCT_COOKIE)


def test_registration_requires_mail_ownership_and_new_password(anon_client):
    email = f"verify-{uuid.uuid4().hex[:8]}@example.com"
    resp = anon_client.post("/account/register", json={
        "email": email, "displayName": "Visitor",
        "acceptedTerms": True, "ageConfirmed": True,
    })
    assert resp.status_code == 202
    assert anon_client.post("/account/login", json={
        "email": email, "password": "attacker-pw-123",
    }).status_code == 401
    token = MAIL_OUTBOX[-1][2]
    # No password chosen at registration and no device cookie: the recipient
    # has to set one here (428), never confirmed without.
    assert anon_client.post("/account/email/confirm", json={"token": token}).status_code == 428
    assert anon_client.post("/account/email/confirm", json={
        "token": token, "password": "owner-pw-123",
    }).status_code == 200
    assert anon_client.post("/account/login", json={
        "email": email, "password": "attacker-pw-123",
    }).status_code == 401
    assert anon_client.post("/account/login", json={
        "email": email, "password": "owner-pw-123",
    }).status_code == 200


def test_register_duplicate_email_has_generic_response(anon_client):
    first = _register(anon_client)
    other = TestClient(app)
    dup = other.post("/account/register", json={
        "email": first["email"], "displayName": "X",
        "acceptedTerms": True, "ageConfirmed": True,
    })
    assert dup.status_code == 202
    assert dup.json() == {
        "accepted": True,
        "message": "Falls noch kein Konto existierte, wurde ein Bestätigungslink versendet.",
    }


def test_confirmation_weak_password_rejected(anon_client):
    resp = anon_client.post("/account/register", json={
        "email": f"weak-{uuid.uuid4().hex[:8]}@example.com", "displayName": "X",
        "acceptedTerms": True, "ageConfirmed": True,
    })
    assert resp.status_code == 202
    assert anon_client.post("/account/email/confirm", json={
        "token": MAIL_OUTBOX[-1][2], "password": "123",
    }).status_code == 400


def test_registration_requires_accepting_the_terms(anon_client):
    email = f"consent-{uuid.uuid4().hex[:8]}@example.com"
    # Since 2026-11-20 the minimum age is confirmed with the terms: without
    # them a registration is refused, the age flag alone does not count.
    for payload in (
        {"email": email, "displayName": "X"},
        {"email": email, "displayName": "X", "ageConfirmed": True},
    ):
        resp = anon_client.post("/account/register", json=payload)
        assert resp.status_code == 400, resp.text
    # No verification mail is sent for a rejected registration.
    assert all(entry[0] != email for entry in MAIL_OUTBOX)
    # The terms alone are enough; the age is recorded with them.
    assert anon_client.post("/account/register", json={
        "email": email, "displayName": "X", "acceptedTerms": True,
    }).status_code == 202


def test_registration_records_consent(anon_client):
    from app.account import service
    from app.db.session import SessionLocal
    from app.models import AppUser
    from sqlalchemy import select

    email = f"recorded-{uuid.uuid4().hex[:8]}@example.com"
    resp = anon_client.post("/account/register", json={
        "email": email, "displayName": "X",
        "acceptedTerms": True, "ageConfirmed": True,
    })
    assert resp.status_code == 202, resp.text
    with SessionLocal() as db:
        user = db.scalar(select(AppUser).where(AppUser.email == email))
        assert user is not None
        assert user.terms_accepted_version == service.TERMS_VERSION
        assert user.terms_accepted_at is not None
        assert user.age_confirmed_at is not None


# --- password chosen at registration -------------------------------------

def _register_with_password(c: TestClient, email: str, pw: str):
    resp = c.post("/account/register", json={
        "email": email, "displayName": "Visitor", "password": pw, "acceptedTerms": True,
    })
    assert resp.status_code == 202, resp.text
    return MAIL_OUTBOX[-1][2]


def test_password_at_registration_confirms_in_the_same_browser(anon_client):
    email = f"same-{uuid.uuid4().hex[:8]}@example.com"
    token = _register_with_password(anon_client, email, "chosen-pw-123")
    # Before the link is opened the chosen password signs nobody in.
    assert TestClient(app).post("/account/login", json={
        "email": email, "password": "chosen-pw-123",
    }).status_code == 401
    # Back in the registering browser: confirmed without asking again, and
    # signed in right away.
    confirm = anon_client.post("/account/email/confirm", json={"token": token})
    assert confirm.status_code == 200, confirm.text
    assert anon_client.cookies.get(ACCT_COOKIE)
    assert anon_client.get("/account/me").json()["email"] == email
    assert TestClient(app).post("/account/login", json={
        "email": email, "password": "chosen-pw-123",
    }).status_code == 200


def test_link_on_another_device_asks_for_the_password(anon_client):
    email = f"other-{uuid.uuid4().hex[:8]}@example.com"
    token = _register_with_password(anon_client, email, "registrant-pw-123")
    other = TestClient(app)
    assert other.post("/account/email/confirm", json={"token": token}).status_code == 428
    assert other.post("/account/email/confirm", json={
        "token": token, "password": "recipient-pw-123",
    }).status_code == 200
    # The mailbox holder's choice stands; the registrant's does not.
    assert TestClient(app).post("/account/login", json={
        "email": email, "password": "registrant-pw-123",
    }).status_code == 401
    assert TestClient(app).post("/account/login", json={
        "email": email, "password": "recipient-pw-123",
    }).status_code == 200


def test_a_later_registration_of_an_unconfirmed_address_voids_the_earlier_link(anon_client):
    email = f"again-{uuid.uuid4().hex[:8]}@example.com"
    first_token = _register_with_password(anon_client, email, "first-pw-12345")
    later = TestClient(app)
    later_token = _register_with_password(later, email, "later-pw-123456")
    assert later_token != first_token
    assert anon_client.post("/account/email/confirm", json={"token": first_token}).status_code == 400
    assert later.post("/account/email/confirm", json={"token": later_token}).status_code == 200
    assert TestClient(app).post("/account/login", json={
        "email": email, "password": "later-pw-123456",
    }).status_code == 200


def test_registration_with_a_weak_password_is_refused(anon_client):
    resp = anon_client.post("/account/register", json={
        "email": f"weakreg-{uuid.uuid4().hex[:8]}@example.com", "displayName": "X",
        "password": "123", "acceptedTerms": True,
    })
    assert resp.status_code == 400


def test_login_me_logout_flow(acct):
    c = acct["client"]
    assert c.get("/account/me").json()["email"] == acct["email"]
    assert c.post("/account/logout").status_code == 204
    assert c.get("/account/me").status_code == 401
    # log back in on a fresh client
    fresh = TestClient(app)
    login = fresh.post("/account/login", json={
        "email": acct["email"], "password": acct["password"],
    })
    assert login.status_code == 200
    assert fresh.get("/account/me").status_code == 200


def test_login_wrong_password_401(acct):
    fresh = TestClient(app)
    resp = fresh.post("/account/login", json={
        "email": acct["email"], "password": "wrong",
    })
    assert resp.status_code == 401
    assert not fresh.cookies.get(ACCT_COOKIE)


def test_me_requires_auth(anon_client):
    assert anon_client.get("/account/me").status_code == 401


# --- token separation ------------------------------------------------------

def test_admin_token_is_rejected_by_account_api(acct):
    """An admin session JWT placed in the account cookie must not authenticate —
    the typ claim separates the two audiences."""
    from app.auth.security import create_session_token

    admin_token = create_session_token(uuid.uuid4(), "admin")
    c = TestClient(app)
    c.cookies.set(ACCT_COOKIE, admin_token)
    assert c.get("/account/me").status_code == 401


def test_account_token_is_rejected_by_admin_api(acct):
    """Symmetric: an app session cookie must not open the admin /auth/me."""
    from app.config import get_settings as gs

    token = acct["client"].cookies.get(ACCT_COOKIE)
    c = TestClient(app)
    c.cookies.set(gs().auth_cookie_name, token)
    assert c.get("/auth/me").status_code == 401


# --- profile / password ----------------------------------------------------

def test_update_profile_name_and_email(acct):
    c = acct["client"]
    new_email = f"renamed-{uuid.uuid4().hex[:8]}@example.com"
    resp = c.patch("/account/profile", json={"displayName": "Neuer Name"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["displayName"] == "Neuer Name"
    change = c.post("/account/email/change", json={
        "email": new_email, "password": acct["password"],
    })
    assert change.status_code == 200, change.text
    assert change.json()["email"] == acct["email"]
    assert change.json()["pendingEmail"] == new_email
    first_token = MAIL_OUTBOX[-1][2]
    resent = c.post("/account/email/change", json={
        "email": new_email, "password": acct["password"],
    })
    assert resent.status_code == 200, resent.text
    assert c.post("/account/email/confirm", json={"token": first_token}).status_code == 400
    assert c.post("/account/email/confirm", json={"token": MAIL_OUTBOX[-1][2]}).status_code == 200
    assert c.get("/account/me").status_code == 401
    assert c.post("/account/login", json={
        "email": new_email, "password": acct["password"],
    }).status_code == 200


def test_update_profile_duplicate_email_409(acct):
    other = _register(TestClient(app))
    resp = acct["client"].post("/account/email/change", json={
        "email": other["email"], "password": acct["password"],
    })
    assert resp.status_code == 400


def test_change_password(acct):
    c = acct["client"]
    # wrong current password
    assert c.post("/account/password", json={
        "oldPassword": "nope", "newPassword": "brandnew-123",
    }).status_code == 400
    # correct
    assert c.post("/account/password", json={
        "oldPassword": acct["password"], "newPassword": "brandnew-123",
    }).status_code == 204
    assert c.get("/account/me").status_code == 200
    # new password works
    fresh = TestClient(app)
    assert fresh.post("/account/login", json={
        "email": acct["email"], "password": "brandnew-123",
    }).status_code == 200


def test_preferences_persist_and_are_exported(acct):
    c = acct["client"]
    preferences = {
        "units": {"wind": "bft", "wave": "ft", "temp": "f", "distance": "mi"},
        "sports": ["wing", "kitesurf"], "submissionEmails": True,
        "conditions": {
            "wing": {"windMinKn": 12, "windMaxKn": 28, "waveMaxM": 1.5},
            "kitesurf": {"windMinKn": 14, "waterTempMinC": 10},
        },
    }
    changed = c.patch("/account/preferences", json=preferences)
    assert changed.status_code == 200, changed.text
    assert changed.json()["preferences"] == preferences
    assert c.get("/account/me").json()["preferences"] == preferences
    export = c.get("/account/export")
    assert export.status_code == 200
    assert export.json()["account"]["preferences"] == preferences

    invalid = c.patch("/account/preferences", json={
        "conditions": {"wing": {"windMinKn": 30, "windMaxKn": 12}},
    })
    assert invalid.status_code == 422
    assert c.get("/account/me").json()["preferences"] == preferences

    cleared = c.patch("/account/preferences", json={
        "conditions": {"wing": {"windMaxKn": 28}},
    })
    assert cleared.status_code == 200
    assert cleared.json()["preferences"]["conditions"] == {"wing": {"windMaxKn": 28}}


# --- favourites ------------------------------------------------------------

def test_favorites_add_list_remove(acct, spot_id, db):
    c = acct["client"]
    spot = db.get(Spot, uuid.UUID(spot_id))
    spot.status = "published"
    db.commit()
    assert c.get("/account/favorites").json()["items"] == []

    assert c.put(f"/account/favorites/{spot_id}").status_code == 204
    # idempotent
    assert c.put(f"/account/favorites/{spot_id}").status_code == 204

    items = c.get("/account/favorites").json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == spot_id
    assert items[0]["name"].startswith("Acct Spot")
    assert items[0]["sports"] == ["kitesurf"]
    assert items[0]["region"]

    assert db.scalar(select(Favorite).where(Favorite.spot_id == uuid.UUID(spot_id)))

    assert c.delete(f"/account/favorites/{spot_id}").status_code == 204
    assert c.get("/account/favorites").json()["items"] == []


def test_favorite_unknown_spot_404(acct):
    resp = acct["client"].put(f"/account/favorites/{uuid.uuid4()}")
    assert resp.status_code == 404


def test_favorite_draft_spot_404(acct, spot_id):
    assert acct["client"].put(f"/account/favorites/{spot_id}").status_code == 404


def test_saved_spot_disappears_when_unpublished(acct, spot_id, db):
    spot = db.get(Spot, uuid.UUID(spot_id))
    spot.status = "published"
    db.commit()
    c = acct["client"]
    assert c.put(f"/account/favorites/{spot_id}").status_code == 204
    spot.status = "draft"
    db.commit()
    assert c.get("/account/favorites").json()["items"] == []


def test_favorites_require_auth(anon_client):
    assert anon_client.get("/account/favorites").status_code == 401
    assert anon_client.put(f"/account/favorites/{uuid.uuid4()}").status_code == 401


def test_visited_spots_are_durable_and_removable(acct, spot_id, db):
    spot = db.get(Spot, uuid.UUID(spot_id))
    spot.status = "published"
    db.commit()
    c = acct["client"]
    saved = c.put(f"/account/visits/{spot_id}", json={
        "visitedAt": "2026-10-29", "outcome": "worthwhile", "notes": "Lokale Hinweise geprüft",
    })
    assert saved.status_code == 200, saved.text
    assert saved.json()["visitedAt"] == "2026-10-29"
    assert c.get("/account/visits").json()["items"][0]["spotId"] == spot_id
    assert c.delete(f"/account/visits/{spot_id}").status_code == 204
    assert c.get("/account/visits").json()["items"] == []


def test_visit_rejects_future_date(acct, spot_id, db):
    spot = db.get(Spot, uuid.UUID(spot_id))
    spot.status = "published"
    db.commit()
    assert acct["client"].put(f"/account/visits/{spot_id}", json={
        "visitedAt": "2099-01-01",
    }).status_code == 422


# --- spot proposals --------------------------------------------------------

def test_submission_create_and_list(acct, db):
    c = acct["client"]
    assert c.get("/account/submissions").json()["items"] == []

    # A name no catalog spot can carry: a real one ("Fehmarn Wulfener Hals")
    # gets a 409 whenever an earlier test left that seed spot published.
    name = f"Testvorschlag {uuid.uuid4().hex[:8]}"
    created = c.post("/account/submissions", json={"name": name})
    assert created.status_code == 201, created.text
    assert created.json()["status"] == "pending"
    assert created.json()["name"] == name

    items = c.get("/account/submissions").json()["items"]
    assert len(items) == 1
    assert items[0]["name"] == name
    assert items[0]["reviewNote"] is None
    assert c.delete(f"/account/submissions/{items[0]['id']}").status_code == 204
    assert c.get("/account/submissions").json()["items"][0]["status"] == "withdrawn"

    # linked to the account by app_user_id
    row = db.scalar(
        select(SpotSubmission).where(SpotSubmission.id == uuid.UUID(items[0]["id"]))
    )
    uid = acct["body"]["id"]
    assert str(row.app_user_id) == uid
    # clean up the submission (no cascade from a region here)
    db.delete(row)
    db.commit()


def test_guest_proposal_needs_no_account(anon_client, spot_id, db):
    spot = db.get(Spot, uuid.UUID(spot_id))
    db.get(Region, spot.region_id).status = "published"
    db.commit()
    body = {
        "name": f"Gastvorschlag {uuid.uuid4().hex[:8]}", "regionId": str(spot.region_id),
        "lat": 54.45, "lon": 10.25, "sports": ["wing"],
    }
    # A name alone is only enough with an account; a filled hidden field is a bot.
    assert anon_client.post("/account/submissions", json={"name": "x"}).status_code == 409
    assert anon_client.post("/account/submissions", json={**body, "website": "x"}).status_code == 400
    created = anon_client.post("/account/submissions", json={**body, "email": "gast@example.com"})
    assert created.status_code == 201, created.text
    assert "gast@example.com" not in created.text
    row = db.get(SpotSubmission, uuid.UUID(created.json()["id"]))
    assert row.app_user_id is None and row.status == "pending"
    assert row.submitter_email == "gast@example.com" and row.ip_hash
    assert anon_client.post("/account/submissions", json=body).status_code == 409
    # The list of proposals stays private.
    assert anon_client.get("/account/submissions").status_code == 401
    db.delete(row)
    db.commit()


def test_similar_spots_are_open_to_guests(anon_client, spot_id, db):
    spot = db.get(Spot, uuid.UUID(spot_id))
    spot.status = "published"
    db.commit()
    found = anon_client.get("/account/submissions/similar", params={"q": spot.name}).json()["items"]
    assert spot_id in [item["id"] for item in found]


# --- lists of saved spots and the guest's hand-over -------------------------

def _publish(db, spot_id):
    db.get(Spot, uuid.UUID(spot_id)).status = "published"
    db.commit()


def test_favorite_lists_crud_and_membership(acct, spot_id, db):
    _publish(db, spot_id)
    c = acct["client"]
    created = c.post("/account/favorites/lists", json={"name": " Ostsee  Sommer "})
    assert created.status_code == 201, created.text
    list_id = created.json()["id"]
    assert created.json()["name"] == "Ostsee Sommer"
    assert c.post("/account/favorites/lists", json={"name": "ostsee sommer"}).status_code == 409

    # Only a saved spot can be put into a list, and only into one's own.
    assert c.put(f"/account/favorites/{spot_id}/lists", json={"listIds": [list_id]}).status_code == 404
    c.put(f"/account/favorites/{spot_id}")
    assert c.put(f"/account/favorites/{spot_id}/lists", json={"listIds": [str(uuid.uuid4())]}).status_code == 404
    assert c.put(f"/account/favorites/{spot_id}/lists", json={"listIds": [list_id]}).status_code == 204
    body = c.get("/account/favorites").json()
    assert body["items"][0]["listIds"] == [list_id]
    assert body["lists"] == [{"id": list_id, "name": "Ostsee Sommer"}]
    assert c.get("/account/export").json()["favorite_lists"][0]["spot_ids"] == [spot_id]

    assert c.patch(f"/account/favorites/lists/{list_id}", json={"name": "Herbst"}).json()["name"] == "Herbst"
    # Deleting the list keeps the spot.
    assert c.delete(f"/account/favorites/lists/{list_id}").status_code == 204
    body = c.get("/account/favorites").json()
    assert body["lists"] == [] and [i["id"] for i in body["items"]] == [spot_id]
    assert body["items"][0]["listIds"] == []


def test_favorite_lists_belong_to_one_account(acct, db):
    guest = TestClient(app)
    assert guest.post("/account/favorites/merge", json={}).status_code == 401
    assert guest.post("/account/favorites/lists", json={"name": "x"}).status_code == 401

    c = acct["client"]
    other = AppUser(email=f"other-{uuid.uuid4().hex[:8]}@example.com", password_hash="x", display_name="Other")
    db.add(other)
    db.flush()
    foreign = FavoriteList(app_user_id=other.id, name="Fremd")
    db.add(foreign)
    db.commit()
    foreign_id = foreign.id
    assert c.patch(f"/account/favorites/lists/{foreign_id}", json={"name": "Meins"}).status_code == 404
    c.delete(f"/account/favorites/lists/{foreign_id}")
    db.expire_all()
    assert db.get(FavoriteList, foreign_id).name == "Fremd"
    db.delete(other)
    db.commit()


def test_guest_spots_merge_into_the_account_once(acct, spot_id, db):
    _publish(db, spot_id)
    c = acct["client"]
    gone = str(uuid.uuid4())
    body = {
        "spots": [
            {"id": spot_id, "addedAt": "2026-10-01T10:00:00Z", "name": "ignored"},
            {"id": gone, "addedAt": "2026-10-01T10:00:00Z"},
        ],
        "lists": [{"name": "Urlaub", "spotIds": [spot_id, gone]}, {"name": "Leer", "spotIds": []}],
    }
    first = c.post("/account/favorites/merge", json=body)
    assert first.status_code == 200, first.text
    second = c.post("/account/favorites/merge", json={**body, "lists": [{"name": "URLAUB", "spotIds": [spot_id]}]})
    assert second.json() == first.json()
    result = first.json()
    assert [item["id"] for item in result["items"]] == [spot_id]
    assert result["items"][0]["addedAt"].startswith("2026-10-01")
    assert sorted(row["name"] for row in result["lists"]) == ["Leer", "Urlaub"]
    urlaub = next(row["id"] for row in result["lists"] if row["name"] == "Urlaub")
    assert result["items"][0]["listIds"] == [urlaub]


def test_saved_marker_is_set_and_cleared_without_an_account(anon_client):
    response = anon_client.put("/account/saved-marker")
    assert response.status_code == 204
    assert "swd_saved=1" in response.headers["set-cookie"]
    assert "HttpOnly" not in response.headers["set-cookie"]
    cleared = anon_client.delete("/account/saved-marker")
    assert cleared.status_code == 204 and "Max-Age=0" in cleared.headers["set-cookie"]


def test_public_spots_by_ids(anon_client, spot_id, db):
    _publish(db, spot_id)
    rows = anon_client.get("/spots", params={"ids": f"{spot_id},{uuid.uuid4()},x"}).json()
    assert [row["id"] for row in rows] == [spot_id]
    assert anon_client.get("/spots", params={"ids": "x"}).json() == []


def test_proposal_stores_location_and_rejects_existing_spot(acct, spot_id, db):
    c = acct["client"]
    spot = db.get(Spot, uuid.UUID(spot_id))
    region_id = str(spot.region_id)
    spot.status = "published"
    # Proposals may only target a published region (admin-created regions start
    # as draft), so publish it alongside the spot.
    db.get(Region, spot.region_id).status = "published"
    db.commit()

    duplicate = c.post("/account/submissions", json={
        "name": spot.name, "regionId": region_id,
        "lat": 54.41, "lon": 10.22, "sports": ["kitesurf"],
    })
    assert duplicate.status_code == 409

    created = c.post("/account/submissions", json={
        "name": "Neuer Küstenabschnitt", "regionId": region_id,
        "lat": 54.45, "lon": 10.25, "sports": ["wing"],
    })
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["regionId"] == region_id
    assert item["lat"] == 54.45 and item["lon"] == 10.25
    assert item["sports"] == ["wing"]
    row = db.get(SpotSubmission, uuid.UUID(item["id"]))
    assert row.payload["region_id"] == region_id
    db.delete(row)
    db.commit()


def test_signed_in_correction_appears_in_profile_activity(acct, spot_id, db):
    spot = db.get(Spot, uuid.UUID(spot_id))
    spot.status = "published"
    db.commit()
    c = acct["client"]
    response = c.post("/submissions", json={
        "payload": {
            "kind": "spot_edit_suggestion", "spot_id": spot_id,
            "field": "location", "message": "Der Einstieg liegt weiter östlich.",
        },
    })
    assert response.status_code == 201, response.text
    item_id = response.json()["id"]
    activity = c.get("/account/activity")
    assert activity.status_code == 200
    assert any(item["id"] == item_id and item["kind"] == "correction"
               for item in activity.json()["items"])
    assert c.get("/account/submissions").json()["items"] == []
    row = db.get(SpotSubmission, uuid.UUID(item_id))
    db.delete(row)
    db.commit()


def test_password_reset_invalidates_old_sessions(acct):
    c = acct["client"]
    assert c.post("/account/password-reset/request", json={"email": acct["email"]}).status_code == 202
    assert MAIL_OUTBOX[-1][1] == "reset"
    token = MAIL_OUTBOX[-1][2]
    assert c.post("/account/password-reset/confirm", json={
        "token": token, "password": "reset-owner-123",
    }).status_code == 204
    assert c.get("/account/me").status_code == 401
    assert c.post("/account/password-reset/confirm", json={
        "token": token, "password": "again-owner-123",
    }).status_code == 400
