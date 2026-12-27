"""Search orchestration: text -> geocode -> spatial -> rank, plus map/portfolio."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.scoring import Scorer, default_scorer, distance_decay_d0
from app.scoring.context import primary_sport
from app.scoring.params import WEEK_GOOD_THRESHOLD, get_params
from app.search.geocode import Geocoder, classify_geocode
from app.search.pins import build_pins, coords, spot_brief
from app.search.ranking import rank_nearby
from app.search.spatial import (
    bounds_query,
    search_by_geometry,
    search_nearby_spots,
)
from app.search.text import search_entities
from app.search.timewindow import N_WEEKS, coverage_intensity


# --- serialisation helpers -------------------------------------------------

def _ranked_brief(r: dict) -> dict:
    return {
        **spot_brief(r["spot"]),
        "distance_m": round(r["distance_m"], 1) if r["distance_m"] is not None else None,
    }


def _region_brief(region: Any) -> dict:
    center = None
    if getattr(region, "center", None) is not None:
        from geoalchemy2.shape import to_shape

        p = to_shape(region.center)
        center = {"lat": p.y, "lon": p.x}
    return {
        "id": str(region.id),
        "slug": region.slug,
        "name": region.name,
        "center": center,
    }


def _anchor_point(spots: list[Any], regions: list[Any]) -> dict | None:
    if spots:
        lat, lon = coords(spots[0])
        return {"lat": lat, "lon": lon}
    for r in regions:
        if getattr(r, "center", None) is not None:
            from geoalchemy2.shape import to_shape

            p = to_shape(r.center)
            return {"lat": p.y, "lon": p.x}
    return None


def _with_sport(
    profile: dict | None, sport: str | None, variant: str | None = None
) -> dict | None:
    """Make the active sport/variant visible to the (sport-aware) scorer.

    The scorer reads ``profile['sport']``/``profile['variant']`` to decide *what*
    to score; the spatial layer only uses them to filter. Without this a spot
    would be scored/coloured for its first listed sport rather than the selected
    one, and a foil variant would never surface as "nicht ausreichend bewertet".
    """
    if not sport and not variant:
        return profile
    out = {**(profile or {})}
    if sport:
        out["sport"] = sport
    if variant:
        out["variant"] = variant
    return out


class _WindowCoverageScorer:
    """Adapt weekly scorers to the established reliability-first window score."""

    def __init__(self, base: Any, weeks: list[int], sport: str | None, db: Any) -> None:
        self.base = base
        self.weeks = weeks
        self.sport = sport
        self.db = db
        self.params_by_sport: dict[str, dict] = {}

    def score(self, spot: Any, _time_context: dict | None, profile: dict | None) -> float:
        score_window = getattr(self.base, "score_window", None)
        if callable(score_window):
            values = score_window(spot, self.weeks, profile)
        else:
            values = [
                self.base.score(spot, {"week": week}, profile)
                for week in self.weeks
            ]

        weekly_scores = [0.0] * N_WEEKS
        for week, value in zip(self.weeks, values):
            if 1 <= week <= N_WEEKS:
                weekly_scores[week - 1] = max(0.0, min(1.0, float(value)))

        active_sport = self.sport or primary_sport(spot)
        if active_sport:
            if active_sport not in self.params_by_sport:
                self.params_by_sport[active_sport] = get_params(active_sport, self.db)
            threshold = self.params_by_sport[active_sport]["week_good_threshold"]
        else:
            threshold = WEEK_GOOD_THRESHOLD

        coverage, intensity = coverage_intensity(
            weekly_scores, self.weeks, threshold
        )
        return 0.65 * coverage + 0.35 * intensity


def _rank_rows(rows, sport, time_context, profile, db, scorer, variant=None) -> list[dict]:
    d0 = distance_decay_d0(sport, db)
    rank_scorer = scorer
    rank_context = time_context
    weeks = (time_context or {}).get("weeks")
    if weeks:
        rank_scorer = _WindowCoverageScorer(scorer, weeks, sport, db)
        # The wrapper already scores the whole window; without "weeks" here
        # rank_nearby would average the same window once per week again.
        rank_context = {key: value for key, value in time_context.items() if key != "weeks"}
    ranked = rank_nearby(
        rows,
        rank_context,
        _with_sport(profile, sport, variant),
        scorer=rank_scorer,
        d0_km=d0,
    )
    record_ranked = getattr(scorer, "record_ranked", None)
    if callable(record_ranked):
        for row in ranked:
            record_ranked(row["spot"], row["score"], row["rank_score"])
    if sport == "kitesurf":
        from app.recommendations.service import recommendable_spot_ids

        eligible = recommendable_spot_ids(
            db, [row["spot"] for row in ranked], sport
        )
        # Stable partition: personalization order stays intact within both
        # groups, while incomplete records remain discoverable at the end.
        ranked.sort(key=lambda row: row["spot"].id not in eligible)
    return [_ranked_brief(r) for r in ranked]


_MIN_PREFIX_PIN = 3


def _is_direct_hit(query: str, spot: Any) -> bool:
    """The visitor named this spot: exact name/alias, or a name prefix (>= 3 chars).

    Both normalisations are tried — the stored ``normalized_name`` comes from
    :func:`app.names.normalize_name` (casefold + Latin fold), the entity index
    queries with :func:`app.search.text.normalize`.
    """
    from app.names import normalize_name
    from app.search.text import _aliases, normalize

    candidates = {c for c in (normalize(query), normalize_name(query).strip()) if c}
    if not candidates:
        return False
    name = getattr(spot, "normalized_name", None) or normalize(getattr(spot, "name", "") or "")
    if name in candidates:
        return True
    if any(normalize(alias) in candidates for alias in _aliases(spot)):
        return True
    return any(len(c) >= _MIN_PREFIX_PIN and name.startswith(c) for c in candidates)


def _direct_hits_first(query: str, matched_spots: list[Any], spots_out: list[dict]) -> list[dict]:
    """Lift the spots the query names above the score-ranked neighbourhood.

    The neighbourhood ranking (score x distance) decides the order of everything
    *around* a named spot; the named spot itself is what the visitor asked for and
    always comes first. Order among direct hits follows the entity index (exact
    before prefix). A direct hit the sport filter excluded stays excluded.

    Direct hits carry ``direct_hit: True`` so the results page can lead with
    them alone (and zoom the map onto them) instead of treating the whole
    neighbourhood as a match.
    """
    order = {
        str(spot.id): i
        for i, spot in enumerate(matched_spots)
        if _is_direct_hit(query, spot)
    }
    if not order:
        return spots_out
    direct = sorted(
        ({**s, "direct_hit": True} for s in spots_out if s["id"] in order),
        key=lambda s: order[s["id"]],
    )
    rest = [s for s in spots_out if s["id"] not in order]
    return direct + rest


# --- orchestration ---------------------------------------------------------

def search(
    query: str,
    *,
    sport: str | None = None,
    variant: str | None = None,
    time_context: dict | None = None,
    profile: dict | None = None,
    db: Session,
    geocoder: Geocoder,
    scorer: Scorer | None = None,
) -> dict:
    """Resolve a free-text query to ranked spots/regions.

    First the own entity index; if it hits, ranked spots in the vicinity of the
    best match are returned alongside the matched regions. Otherwise the query is
    geocoded: a **point** drives an adaptive radius search, an **area** drives a
    **bounds** query. The geocoded place itself is never returned as a hit.
    """
    scorer = scorer or default_scorer(db)
    ent = search_entities(query, db=db)
    regionen, matched_spots = ent["regionen"], ent["spots"]

    if regionen or matched_spots:
        anchor = _anchor_point(matched_spots, regionen)
        if anchor is not None:
            rows = search_nearby_spots(anchor, sport, db=db, variant=variant)
            spots_out = _rank_rows(rows, sport, time_context, profile, db, scorer, variant)
            spots_out = _direct_hits_first(query, matched_spots, spots_out)
        else:
            spots_out = [spot_brief(s) for s in matched_spots]
        regions_out = [_region_brief(r) for r in regionen]
        return {
            "regionen": regions_out,
            "spots": spots_out,
            "treffer": len(regions_out) + len(spots_out),
            "resolved": "entities",
        }

    geo = classify_geocode(query, geocoder=geocoder)
    if geo is None:
        return {"regionen": [], "spots": [], "treffer": 0, "resolved": "none"}

    if geo["type"] == "point":
        rows = search_nearby_spots(geo["point"], sport, db=db, variant=variant)
    else:
        rows = bounds_query(geo["bounds"], sport, db=db, variant=variant)
    spots_out = _rank_rows(rows, sport, time_context, profile, db, scorer, variant)
    return {
        "regionen": [],
        "spots": spots_out,
        "treffer": len(spots_out),
        "resolved": geo["type"],
        "geocode": {"type": geo["type"], "name": geo["name"]},
    }


def search_geometry(
    shape: dict,
    *,
    sport: str | None = None,
    variant: str | None = None,
    time_context: dict | None = None,
    profile: dict | None = None,
    db: Session,
    scorer: Scorer | None = None,
) -> dict:
    """Rank spots inside a drawn circle/rectangle."""
    scorer = scorer or default_scorer(db)
    rows = search_by_geometry(shape, sport, db=db, variant=variant)
    spots_out = _rank_rows(rows, sport, time_context, profile, db, scorer, variant)
    return {"shape": shape, "spots": spots_out, "treffer": len(spots_out)}


def query_map(
    bounds: dict,
    *,
    time_context: dict | None = None,
    sport: str | None = None,
    variant: str | None = None,
    profile: dict | None = None,
    db: Session,
    scorer: Scorer | None = None,
) -> dict:
    """Pins for a viewport bbox, coloured by value."""
    scorer = scorer or default_scorer(db)
    rows = bounds_query(bounds, sport, db=db, variant=variant)
    pins = build_pins(
        [r[0] for r in rows], time_context, _with_sport(profile, sport, variant),
        scorer=scorer,
    )
    return {"bounds": bounds, "sport": sport, "variant": variant, "pins": pins}


def query_portfolio(
    level: str = "region",
    *,
    time_context: dict | None = None,
    sport: str | None = None,
    profile: dict | None = None,
    db: Session,
    scorer: Scorer | None = None,
) -> dict:
    """Portfolio of maps, kept in sync with :func:`query_map`'s pin logic.

    ``level="region"`` returns one pin-map per region; ``level="global"`` returns
    a single map of all spots.
    """
    scorer = scorer or default_scorer(db)
    from app.models import Region, Spot
    from app.public_catalog import PUBLISHED

    profile = _with_sport(profile, sport)
    # Scoring reads every spot's climatology week: load it in this query.
    stmt = select(Spot).where(Spot.status == PUBLISHED)
    if sport:
        stmt = stmt.where(Spot.sports.any(sport))
    spots = list(db.scalars(stmt).all())

    if level == "global":
        pins = build_pins(spots, time_context, profile, scorer=scorer)
        return {"level": level, "sport": sport, "maps": [{"region_id": None, "pins": pins}]}

    region_names = {
        str(r.id): r.name
        for r in db.scalars(select(Region).where(Region.status == PUBLISHED)).all()
    }
    by_region: dict[str, list] = {}
    for s in spots:
        by_region.setdefault(str(s.region_id), []).append(s)

    maps = [
        {
            "region_id": rid,
            "region_name": region_names.get(rid),
            "pins": build_pins(rspots, time_context, profile, scorer=scorer),
        }
        for rid, rspots in by_region.items()
    ]
    return {"level": level, "sport": sport, "maps": maps}


def toggle_sport(
    sport: str | None,
    context: dict,
    *,
    db: Session,
    geocoder: Geocoder | None = None,
    scorer: Scorer | None = None,
) -> dict:
    """Re-run the previous query with a new sport filter (re-rank / re-colour).

    ``context`` carries ``kind`` plus the original parameters. Switching to a wave
    sport drops flatwater-only spots because the spatial ``sports`` filter changes.
    """
    kind = context.get("kind")
    tc = context.get("time_context")
    prof = context.get("profile")

    if kind == "search":
        return search(
            context["query"], sport=sport, time_context=tc, profile=prof,
            db=db, geocoder=geocoder, scorer=scorer,
        )
    if kind == "geometry":
        return search_geometry(
            context["shape"], sport=sport, time_context=tc, profile=prof,
            db=db, scorer=scorer,
        )
    if kind == "map":
        return query_map(
            context["bounds"], time_context=tc, sport=sport, profile=prof,
            db=db, scorer=scorer,
        )
    if kind == "portfolio":
        return query_portfolio(
            context.get("level", "region"), time_context=tc, sport=sport,
            profile=prof, db=db, scorer=scorer,
        )
    raise ValueError(f"unknown toggle context kind: {kind!r}")


# --- Sprint 6: open axes, time-window ranking, region reverse ---------------

def _timewindow_brief(r: dict) -> dict:
    return spot_brief(r["spot"])


def _area_spots(area: dict, db: Session, sport: str | None) -> list:
    """Resolve an 'area' to a list of spots.

    ``area`` is one of ``{"region_id": …}``, ``{"spot_id": …}``,
    ``{"bounds": {…}}`` or ``{"point": {lat, lon}, "radius_km": r}``. An empty/None
    area is the whole catalogue (v1 = Europe).
    """
    from app.models import Spot
    from app.public_catalog import PUBLISHED

    area = area or {}
    if area.get("region_id"):
        stmt = (
            select(Spot)
            .where(Spot.region_id == area["region_id"], Spot.status == PUBLISHED)
        )
        if sport:
            stmt = stmt.where(Spot.sports.any(sport))
        return list(db.scalars(stmt).all())
    if area.get("spot_id"):
        spot = db.scalar(
            select(Spot).where(
                Spot.id == area["spot_id"], Spot.status == PUBLISHED
            )
        )
        return [spot] if spot is not None else []
    if area.get("bounds"):
        return [row[0] for row in bounds_query(area["bounds"], sport, db=db)]
    if area.get("point"):
        return [
            row[0]
            for row in search_nearby_spots(
                area["point"], sport, db=db, start_km=area.get("radius_km", 25.0)
            )
        ]
    return catalog_spots(db, sport)  # open place → whole catalogue


def catalog_spots(db: Session, sport: str | None) -> list:
    """All spots in the catalogue (v1 scope = Europe), optionally sport-filtered."""
    from app.models import Spot
    from app.public_catalog import PUBLISHED

    # Scoring reads every spot's climatology week: load it in this query.
    stmt = select(Spot).where(Spot.status == PUBLISHED)
    if sport:
        stmt = stmt.where(Spot.sports.any(sport))
    return list(db.scalars(stmt).all())


def _rank_window(
    db: Session,
    *,
    sport: str | None,
    profile: dict | None,
    window: dict | None,
    region_id: Any,
    limit: int | None,
) -> list[dict]:
    """Coverage-first window ranking of published spots, prefiltered in SQL.

    Same result as ``rank_by_timewindow`` over the catalogue (or a region):
    SQL orders the precomputed season index and returns only the top rows;
    coverage/intensity and the final order are then computed exactly as before.
    Spots whose index row is missing or stale are scored from the histograms.
    """
    from app.models import Spot
    from app.scoring.season_index import rank_window_candidates
    from app.search.timewindow import spot_week_scores, window_weeks

    weeks = window_weeks(window)
    scored, fallback = rank_window_candidates(
        db, sport=sport, profile=profile, weeks=weeks, region_id=region_id, limit=limit
    )
    ids = [spot_id for spot_id, _ in scored] + list(fallback)
    spots = {
        spot.id: spot
        for spot in db.scalars(select(Spot).where(Spot.id.in_(ids))).all()
    } if ids else {}
    params_by_sport: dict[str, dict] = {}

    def params_for(spot: Any) -> dict | None:
        sp = sport or primary_sport(spot)
        if sp is None:
            return None
        if sp not in params_by_sport:
            params_by_sport[sp] = get_params(sp, db)
        return params_by_sport[sp]

    ranked: list[dict] = []

    def add(spot: Any, scores: list[float]) -> None:
        params = params_for(spot)
        threshold = params["week_good_threshold"] if params else WEEK_GOOD_THRESHOLD
        cov, inten = coverage_intensity(scores, weeks, threshold)
        ranked.append(
            {"spot": spot, "coverage": round(cov, 4), "intensity": round(inten, 4)}
        )

    for spot_id, curve in scored:
        spot = spots.get(spot_id)
        if spot is None:
            continue
        if curve is None or (sport or primary_sport(spot)) is None:
            add(spot, [0.0] * N_WEEKS)
        else:
            add(spot, [0.0 if v is None else v for v in curve])
    for spot_id in fallback:
        spot = spots.get(spot_id)
        if spot is None:
            continue
        sp = sport or primary_sport(spot)
        add(spot, spot_week_scores(spot, sp, profile, params_for(spot), db))
    ranked.sort(
        key=lambda r: (-r["coverage"], -r["intensity"], getattr(r["spot"], "name", ""))
    )
    return ranked[:limit] if limit else ranked


def best_spots_in_region(
    region_id,
    *,
    db: Session,
    sport: str | None = None,
    profile: dict | None = None,
    window: dict | None = None,
    limit: int | None = None,
) -> dict:
    """Region → spot zoom: rank a region's spots over a time window (coverage)."""
    ranked = _rank_window(
        db, sport=sport, profile=_with_sport(profile, sport), window=window,
        region_id=region_id, limit=limit,
    )
    out = [_timewindow_brief(r) for r in ranked]
    return {"region_id": str(region_id), "sport": sport, "window": window,
            "spots": out[:limit] if limit else out}


def best_spots_open_place(
    *,
    db: Session,
    sport: str | None = None,
    profile: dict | None = None,
    window: dict | None = None,
    limit: int | None = None,
) -> dict:
    """Open *place*: rank the whole catalogue (Europe) over a time window."""
    ranked = _rank_window(
        db, sport=sport, profile=_with_sport(profile, sport), window=window,
        region_id=None, limit=limit,
    )
    out = [_timewindow_brief(r) for r in ranked]
    return {"scope": "europe", "sport": sport, "window": window,
            "spots": out[:limit] if limit else out}


def best_regions_for_window(
    window: dict | None,
    *,
    db: Session,
    sport: str | None = None,
    profile: dict | None = None,
    limit: int | None = None,
) -> dict:
    """Rank regions over a time window by coverage of their *best* spot."""
    from app.scoring.region import region_score_series
    from app.scoring.season_index import region_window_series
    from app.search.timewindow import coverage_intensity, window_weeks
    from app.scoring.params import WEEK_GOOD_THRESHOLD, get_params
    from app.models import Region, Spot
    from app.public_catalog import PUBLISHED

    weeks = window_weeks(window)
    thr = get_params(sport, db)["week_good_threshold"] if sport else WEEK_GOOD_THRESHOLD

    ranked = []
    # The best spot's curve per region and week, aggregated in SQL from the
    # season index. Spots without a fresh index row are added from their
    # histograms (region_score_series = the same max over spot curves).
    series_by_region, fallback = region_window_series(db, sport=sport, profile=profile)
    fallback_spots: dict[Any, list] = {}
    fallback_ids = [spot_id for ids in fallback.values() for spot_id in ids]
    if fallback_ids:
        for spot in db.scalars(select(Spot).where(Spot.id.in_(fallback_ids))).all():
            fallback_spots.setdefault(spot.region_id, []).append(spot)
    regions = db.scalars(select(Region).where(Region.status == PUBLISHED)).all()
    for region in regions:
        series = list(series_by_region.get(region.id, [0.0] * N_WEEKS))
        if region.id in fallback_spots:
            extra = region_score_series(fallback_spots[region.id], sport, profile, db)
            series = [max(a, b) for a, b in zip(series, extra)]
        cov, inten = coverage_intensity(series, weeks, thr)
        ranked.append(
            {**_region_brief(region), "coverage": round(cov, 4),
             "intensity": round(inten, 4)}
        )
    ranked.sort(key=lambda r: (-r["coverage"], -r["intensity"], r["name"]))
    selected = ranked[:limit] if limit else ranked
    return {
        "sport": sport,
        "window": window,
        "regions": [
            {key: row[key] for key in ("id", "slug", "name", "center")}
            for row in selected
        ],
    }


def best_weeks_for_area(
    area: dict,
    *,
    db: Session,
    sport: str | None = None,
    profile: dict | None = None,
    top: int | None = None,
) -> dict:
    """Open *time*: rank the 52 weeks for the spots in an area."""
    from app.search.timewindow import best_weeks_for_area as _best_weeks

    spots = _area_spots(area, db, sport)
    weeks = _best_weeks(spots, sport, _with_sport(profile, sport), db=db, top=top)
    return {
        "area": area,
        "sport": sport,
        "spot_count": len(spots),
        "weeks": [{"week": row["week"]} for row in weeks],
    }
