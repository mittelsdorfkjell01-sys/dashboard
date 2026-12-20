"""A split is previewable and commits moves, drafts and audit entries together."""

import pytest
from geoalchemy2.shape import from_shape
from shapely.geometry import Point
from sqlalchemy import select

from app.models import Region, Spot, SpotAudit
from scripts.split_region import split


def test_preview_and_atomic_split(db):
    parent = Region(name="Split sample", slug="split-sample", country="IT")
    db.add(parent)
    db.flush()
    spots = []
    for name, lat in [("split-n", 41.0), ("split-s", 39.0)]:
        spot = Spot(
            name=name,
            slug=name,
            region_id=parent.id,
            location=from_shape(Point(9, lat), srid=4326),
        )
        db.add(spot)
        spots.append(spot)
    db.flush()
    args = {"latitude": 40, "north": "Sample North", "south": "Sample South"}
    preview = split(db, parent.slug, **args)
    assert [r["spots"] for r in preview] == [["split-n"], ["split-s"]]
    assert all(spot.region_id == parent.id for spot in spots)
    with pytest.raises(ValueError, match="spot list mismatch"):
        split(db, parent.slug, mapping={"split-s": "Sample South"}, apply=True)

    mapping = {"split-n": "Sample North", "split-s": "Sample South"}
    with db.begin_nested() as transaction:
        assert split(db, parent.slug, mapping=mapping, apply=True) == preview
        children = [db.get(Region, spot.region_id) for spot in spots]
        assert all(
            r.status == "draft" and len(r.season["weeks"]) == 52 for r in children
        )
        assert not parent.spots
        audits = db.scalars(
            select(SpotAudit).where(SpotAudit.spot_id.in_([s.id for s in spots]))
        ).all()
        assert len(audits) == 2 and all(a.action == "split_region" for a in audits)
        transaction.rollback()
    assert all(spot.region_id == parent.id for spot in spots)
    assert not db.scalar(select(Region.id).where(Region.slug == "sample-north"))
