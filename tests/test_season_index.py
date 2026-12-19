"""The precomputed season index must never change a result, only its cost.

Every assertion compares the index-backed path with a direct computation
from the histograms (the pre-index code path).
"""

from __future__ import annotations

import random
import uuid

import pytest
from geoalchemy2 import WKTElement
from sqlalchemy import delete, func, select

from app.models import Region, Spot, SpotSeasonIndex
from app.scoring.engine import SeasonalRuleScorer
from app.scoring.params import SCORING_PARAMS_V1, get_params
from app.scoring.season_index import (
    _reader,
    compute_week_arrays,
    profile_key,
    standard_profiles,
    stale_spot_ids,
    week_arrays,
)
from app.scoring.context import spot_editorial, variant_editorial
from app.search import service
from app.search.timewindow import coverage_intensity, resolve_time_window


def _climatology(seed: int, *, skip_week: int | None = None) -> dict:
    rng = random.Random(seed)
    weeks = []
    for week in range(1, 53):
        if week == skip_week:
            continue
        wind = [[round(rng.random() * 9, 3) if rng.random() < 0.5 else 0 for _ in range(6)] for _ in range(16)]
        swell = [[round(rng.random() * 7, 3) if rng.random() < 0.4 else 0 for _ in range(6)] for _ in range(16)]
        weeks.append(
            {
                "week": week,
                "wind": {"joint": wind, "p50_kt": round(8 + rng.random() * 12, 1),
                         "dir_dominant_deg": rng.choice([0.0, 90.0, 225.0])},
                "swell": {"joint": swell, "period_p50_s": round(6 + rng.random() * 8, 2),
                          "dir_dominant_deg": 270.0},
            }
        )
    return {"weeks": weeks, "schema_version": 1}


def _editorial(seed: int) -> dict:
    rng = random.Random(seed)
    start = rng.choice([0, 45, 180, 270])
    return {
        "usable_wind_directions": [[start, (start + 135) % 360]],
        "usable_swell_directions": [[200, 340]],
        "facing": rng.choice([90, 180, 270]),
    }


@pytest.fixture
def fixture_spots(db):
    suffix = uuid.uuid4().hex[:8]
    region = Region(slug=f"sidx-{suffix}", name=f"Season Index {suffix}", country="ES", status="published")
    db.add(region)
    db.flush()
    spots = []
    for n in range(4):
        spot = Spot(
            slug=f"sidx-{suffix}-{n}",
            name=f"Sidx {suffix} {n}",
            region_id=region.id,
            location=WKTElement(f"POINT({-5 - n * 0.1} 36)", srid=4326),
            status="published",
            sports=["kitesurf", "surf"] if n % 2 == 0 else ["windsurf", "wing"],
            water_type=["sea"],
            facing=90,
            editorial=_editorial(n),
            variant_conditions={
                "kitesurf:classic": {"suitability": "geeignet", "wind_directions": [[30, 150]]},
                "windsurf:fin": {"suitability": "unbekannt"},
            },
            climatology=_climatology(100 + n, skip_week=10 if n == 1 else None),
        )
        db.add(spot)
        spots.append(spot)
    db.commit()  # the season listener builds the index here
    yield region, spots
    db.rollback()
    db.execute(delete(Spot).where(Spot.region_id == region.id))
    db.execute(delete(Region).where(Region.id == region.id))
    db.commit()


def _expected(spot, sport, profile, params, variant=None):
    editorial = variant_editorial(spot, variant) if variant else spot_editorial(spot)
    return compute_week_arrays(spot.climatology, editorial, profile, sport, params)


def test_commit_builds_fresh_rows(db, fixture_spots):
    _region, spots = fixture_spots
    ids = [s.id for s in spots]
    rows = db.scalar(select(func.count()).select_from(SpotSeasonIndex).where(SpotSeasonIndex.spot_id.in_(ids)))
    assert rows > 0
    assert not set(ids) & set(stale_spot_ids(db))


def test_index_equals_histograms_for_every_standard_profile(db, fixture_spots):
    _region, spots = fixture_spots
    for spot in spots:
        for sport in SCORING_PARAMS_V1:
            params = get_params(sport, db)
            for profile in standard_profiles(db, sport, params):
                key = sport
                hit = _reader(db).lookup(db, spot, key, profile_key(profile), __import__(
                    "app.scoring.season_index", fromlist=["params_md5"]).params_md5(params))
                assert hit.kind == "row", (spot.slug, sport, profile)
                got = week_arrays(spot, sport=sport, profile=profile, params=params)
                assert tuple(got[0]) == tuple(_expected(spot, sport, profile, params)[0])
                assert tuple(got[1]) == tuple(_expected(spot, sport, profile, params)[1])


def test_variant_rows_equal_histograms(db, fixture_spots):
    _region, spots = fixture_spots
    params = get_params("kitesurf", db)
    for spot in spots:
        for profile in standard_profiles(db, "kitesurf", params):
            got = week_arrays(spot, sport="kitesurf", profile=profile, params=params,
                              variant="kitesurf:classic")
            want = _expected(spot, "kitesurf", profile, params, variant="kitesurf:classic")
            assert tuple(got[0]) == tuple(want[0]) and tuple(got[1]) == tuple(want[1])


def test_scorer_identical_with_and_without_index(db, fixture_spots):
    _region, spots = fixture_spots
    profiles = [None, {"level": "beginner"}, {"sport": "kitesurf", "variant": "kitesurf:classic"},
                {"sport": "windsurf", "variant": "windsurf:fin"}, {"sport": "surf", "level": "expert"}]
    with_index = {}
    for spot in spots:
        for profile in profiles:
            for week in range(1, 53):
                with_index[(spot.id, str(profile), week)] = SeasonalRuleScorer(db).score(
                    spot, {"week": week}, profile)
    db.execute(delete(SpotSeasonIndex).where(SpotSeasonIndex.spot_id.in_([s.id for s in spots])))
    db.flush()
    for spot in spots:
        for profile in profiles:
            for week in range(1, 53):
                assert SeasonalRuleScorer(db).score(spot, {"week": week}, profile) == with_index[
                    (spot.id, str(profile), week)]


def test_edit_makes_row_stale_and_reader_falls_back(db, fixture_spots):
    _region, spots = fixture_spots
    spot = spots[0]
    params = get_params("kitesurf", db)
    before = week_arrays(spot, sport="kitesurf", profile=None, params=params)
    spot.editorial = {**spot.editorial, "usable_wind_directions": [[300, 20]]}
    db.flush()  # no commit: the index row is now stale
    after = week_arrays(spot, sport="kitesurf", profile=None, params=params)
    assert tuple(after[0]) == tuple(_expected(spot, "kitesurf", None, params)[0])
    assert after != before
    assert spot.id in stale_spot_ids(db)


def test_personal_band_falls_back_to_histograms(db, fixture_spots):
    _region, spots = fixture_spots
    params = get_params("kitesurf", db)
    profile = {"personal_band": {"min_kt": 11.5, "max_kt": 27.0, "ideal_lo_kt": 15.0, "ideal_hi_kt": 22.0}}
    for spot in spots:
        got = week_arrays(spot, sport="kitesurf", profile=profile, params=params)
        assert tuple(got[0]) == tuple(_expected(spot, "kitesurf", profile, params)[0])


def _expected_window_ranking(db, sport, profile, weeks, region_id=None):
    stmt = select(Spot).where(Spot.status == "published")
    if sport:
        stmt = stmt.where(Spot.sports.any(sport))
    if region_id is not None:
        stmt = stmt.where(Spot.region_id == region_id)
    ranked = []
    for spot in db.scalars(stmt):
        sp = sport or (spot.sports[0] if spot.sports else None)
        scores = [0.0] * 52
        thr = 0.4
        if sp is not None:
            params = get_params(sp, db)
            thr = params["week_good_threshold"]
            arrays = _expected(spot, sp, profile, params)
            if arrays is not None:
                scores = [0.0 if v is None else v for v in arrays[0]]
        cov, inten = coverage_intensity(scores, weeks, thr)
        ranked.append((round(cov, 4), round(inten, 4), spot.name, spot.id))
    ranked.sort(key=lambda r: (-r[0], -r[1], r[2]))
    return [(r[3], r[0], r[1]) for r in ranked]


@pytest.mark.parametrize("sport", [None, "kitesurf", "surf"])
@pytest.mark.parametrize("window_input", [None, {"month": 7}, {"weeks": [48, 6]}])
def test_sql_window_ranking_equals_python(db, fixture_spots, sport, window_input):
    region, _spots = fixture_spots
    # Only this fixture's spots in the catalogue: other tests leave spots with
    # deliberately invalid sports or duplicate names behind. Rolled back by
    # the fixture.
    db.execute(
        Spot.__table__.update()
        .where(Spot.region_id.is_distinct_from(region.id))
        .values(status="draft")
    )
    db.flush()
    window = resolve_time_window("season", window_input)
    for region_id in (None, region.id):
        expected = _expected_window_ranking(db, sport, {"sport": sport} if sport else None,
                                            window["weeks"], region_id)
        got = service._rank_window(db, sport=sport, profile={"sport": sport} if sport else None,
                                   window=window, region_id=region_id, limit=None)
        assert [(r["spot"].id, r["coverage"], r["intensity"]) for r in got] == expected
        limited = service._rank_window(db, sport=sport, profile=None, window=window,
                                       region_id=region_id, limit=3)
        assert [r["spot"].id for r in limited] == [r[0] for r in expected[:3]]


def test_sql_region_ranking_equals_python(db, fixture_spots):
    from app.scoring.region import region_score_series
    from app.models import Region as R

    window = resolve_time_window("season", {"month": 2})
    got = service.best_regions_for_window(window, db=db, sport="kitesurf")
    db.execute(delete(SpotSeasonIndex))  # force the histogram path for the reference
    db.flush()
    expected = []
    thr = get_params("kitesurf", db)["week_good_threshold"]
    for region in db.scalars(select(R).where(R.status == "published")):
        spots = [s for s in region.spots if s.status == "published"]
        cov, inten = coverage_intensity(region_score_series(spots, "kitesurf", None, db), window["weeks"], thr)
        expected.append((round(cov, 4), round(inten, 4), region.name, str(region.id)))
    expected.sort(key=lambda r: (-r[0], -r[1], r[2]))
    assert [r["id"] for r in got["regions"]] == [r[3] for r in expected]


def test_rebuild_uses_inputs_from_same_revision_as_hash(db, fixture_spots):
    from sqlalchemy.orm import Session
    from app.models.spot_climatology import SpotClimatology
    from app.scoring.season_index import rebuild_spot

    spot = fixture_spots[1][0]
    old = spot.climatology_record
    assert old.data["weeks"]
    # Simulate the worker holding an old ORM object while an importer commits.
    with Session(db.get_bind()) as writer:
        writer.execute(
            SpotClimatology.__table__.update()
            .where(SpotClimatology.spot_id == spot.id)
            .values(data={"weeks": []})
        )
        writer.commit()
    assert rebuild_spot(db, spot) == 0
    assert db.scalar(select(func.count()).select_from(SpotSeasonIndex)
                     .where(SpotSeasonIndex.spot_id == spot.id)) == 0

def test_savepoint_rollback_preserves_outer_season_edit(db, fixture_spots):
    spot = fixture_spots[1][0]
    spot.editorial = _editorial(90)
    db.flush()
    outer_hash = spot.season_inputs_md5
    with pytest.raises(ValueError):
        with db.begin_nested():
            spot.editorial = _editorial(91)
            db.flush()
            raise ValueError("discard inner edit")
    db.commit()
    assert set(db.scalars(select(SpotSeasonIndex.spot_inputs_md5)
                          .where(SpotSeasonIndex.spot_id == spot.id))) == {outer_hash}
