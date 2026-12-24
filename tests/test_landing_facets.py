"""Landing filter panel: the Einordnung/Stil filters and the facet counts
(GET /spots/landing/facets), added 2026-12-24."""

import pytest
from sqlalchemy import select

from app.admin.constants import LEVELS, SPORTS, STYLES
from app.admin.spots import _point
from app.api._http_cache import LANDING_CACHE_CONTROL
from app.api.spots import LANDING_FACET_OPTIONS
from app.models import Region, Spot
from app.seed.seed import seed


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


@pytest.fixture
def three_spots(db):
    region = db.scalar(select(Region).where(Region.slug == "tarifa"))
    rows = [
        Spot(slug="facet-a", name="ZZ Facet A", region_id=region.id, location=_point(36.1, -5.7),
             sports=["kitesurf"], level=["beginner"], style=["freestyle"],
             editorial_classification="world_class", status="published"),
        Spot(slug="facet-b", name="ZZ Facet B", region_id=region.id, location=_point(36.1, -5.7),
             sports=["kitesurf"], level=["expert"], style=["wave_riding"],
             editorial_classification="worth_trip", status="published"),
        Spot(slug="facet-c", name="ZZ Facet C", region_id=region.id, location=_point(36.1, -5.7),
             sports=["windsurf"], level=["advanced"], style=["freestyle"],
             editorial_classification="world_class", status="published"),
        # Drafts never count.
        Spot(slug="facet-draft", name="ZZ Facet Draft", region_id=region.id, location=_point(36.1, -5.7),
             sports=["kitesurf"], style=["freestyle"], editorial_classification="world_class", status="draft"),
    ]
    db.add_all(rows)
    db.commit()
    try:
        yield rows
    finally:
        for row in rows:
            db.delete(row)
        db.commit()


def test_facet_options_mirror_the_admin_vocabulary():
    assert LANDING_FACET_OPTIONS["sport"] == SPORTS
    assert LANDING_FACET_OPTIONS["level"] == LEVELS
    assert set(LANDING_FACET_OPTIONS["style"]) <= set(STYLES)


def test_facets_count_each_option_against_the_other_groups(client, request):
    params = {"sport": "kitesurf", "classification": "world_class"}
    before = client.get("/spots/landing/facets", params=params).json()
    request.getfixturevalue("three_spots")
    response = client.get("/spots/landing/facets", params=params)
    assert response.status_code == 200
    assert response.headers["cache-control"] == LANDING_CACHE_CONTROL
    after = response.json()

    def delta(group, option):
        return after["groups"][group][option] - before["groups"][group][option]

    assert after["total"] - before["total"] == 1  # only A matches both
    # Sportart ignores its own choice, keeps World Class: A and C.
    assert delta("sport", "all") == 2
    assert delta("sport", "kitesurf") == 1
    assert delta("sport", "windsurf") == 1
    # Einordnung ignores its own choice, keeps Kitesurfen: A and B.
    assert delta("classification", "all") == 2
    assert delta("classification", "world_class") == 1
    assert delta("classification", "worth_trip") == 1
    # Stil and Level apply both choices: only A.
    assert delta("style", "all") == 1
    assert delta("style", "freestyle") == 1
    assert delta("style", "wave_riding") == 0
    assert delta("level", "beginner") == 1
    assert delta("level", "expert") == 0
    assert set(after["groups"]) == set(LANDING_FACET_OPTIONS)
    for group, options in LANDING_FACET_OPTIONS.items():
        assert set(after["groups"][group]) == {"all", *options}


def test_landing_filters_by_classification_and_style(client, three_spots):
    params = {"classification": "world_class", "style": "freestyle", "sort": "az"}
    body = client.get("/spots/landing", params=params).json()
    slugs = {spot["slug"] for spot in body["spots"]}
    assert {"facet-a", "facet-c"} <= slugs
    assert "facet-b" not in slugs and "facet-draft" not in slugs
    facets = client.get(
        "/spots/landing/facets", params={"classification": "world_class", "style": "freestyle"}
    ).json()
    assert body["total"] == facets["total"]


def test_landing_rejects_unknown_filter_values(client):
    assert client.get("/spots/landing", params={"style": "wavekite"}).status_code == 422
    assert client.get("/spots/landing/facets", params={"classification": "x"}).status_code == 422
