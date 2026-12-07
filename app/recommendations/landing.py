"""Landing-page discovery rows built on transparent, published thresholds.

The score-based recommendation ranking stays behind the ``forecast_sorting``
decision gate. The landing rows below do not use that ranking. They apply one
fixed, explainable rule to the persisted forecast, so a spot appears only
because the forecast shows the values named here. They do not weigh the spot
against a rider or against other spots (product decision, 2026-12-07):

* Wind sports (kite, windsurf, wing): mean wind of at least ``WIND_MIN_KT`` and
  at most ``WIND_MAX_KT`` for ``MIN_WINDOW_HOURS`` consecutive daylight hours.
* Surf: swell of at least ``SURF_MIN_SWELL_M`` with a period of at least
  ``SURF_MIN_PERIOD_S`` and wind of at most ``SURF_MAX_WIND_KT`` (or offshore)
  for the same window length.

Both rules also respect the spot's own hard gates (usable wind and swell
directions, strong onshore wind, tide window, night), so an offshore or
blocked direction never counts.

Surfaces:

* ``now``: today and tomorrow (forecast days 0–1).
* ``next_week``: forecast days 2–9, without the spots already shown for
  ``now`` (backfilled from those only if fewer than ``NEXT_WEEK_MIN`` remain).
* ``regions``: regions with at least ``REGION_MIN_SPOTS`` published spots,
  ranked by qualifying days per spot over the full ten-day forecast.
* ``editorial classics``: a daily-rotating random pick of one editorial tier
  (world class / worth a trip) among spots whose wind or wave climatology is
  good for the requested weeks, regardless of the current forecast.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
import hashlib
import random
from typing import Sequence
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.live.cache import Cache
from app.live.client import OpenMeteoClient
from app.models import Region, Spot
from app.public_catalog import PUBLISHED, get_region_spot_stats
from app.recommendations.forecast_data import (
    persisted_forecast_days,
    provider_fallback_allowed,
)
from app.recommendations.service import (
    CACHE_VERSION,
    RecommendationSurface,
    _spot_coords,
    _with_daylight,
)
from app.scoring.context import spot_editorial
from app.scoring.gates import apply_gates
from app.scoring.geometry import angular_diff
from app.scoring.params import SCORING_PARAMS_VERSION, get_params
from app.search.timewindow import (
    coverage_intensity,
    resolve_time_window,
    spot_week_scores,
    window_weeks,
)

RULE_VERSION = 1

WIND_SPORTS = ("kitesurf", "windsurf", "wing")
WIND_MIN_KT = 13.0
WIND_MAX_KT = 35.0
SURF_MIN_SWELL_M = 0.8
SURF_MIN_PERIOD_S = 8.0
SURF_MAX_WIND_KT = 12.0
# A wind blowing at least this far away from the direction a spot faces is
# offshore; offshore wind cleans up a surf break instead of spoiling it.
OFFSHORE_MIN_ANGLE_DEG = 110.0
MIN_WINDOW_HOURS = 3

FORECAST_DAYS = 10
NOW_DAYS = range(0, 2)
NEXT_WEEK_DAYS = range(2, 10)
NEXT_WEEK_MIN = 5

REGION_MIN_SPOTS = 3

# Coverage = share of the requested weeks a spot's climatology rates good.
CLASSIC_MIN_COVERAGE = 0.5
EDITORIAL_TIERS = ("world_class", "worth_trip")

# Gate reasons that block a qualifying hour. Strength reasons are left out on
# purpose: the thresholds above replace the sport's scoring band here.
_BLOCKING_GATES = frozenset({
    "night",
    "direction_unusable",
    "swell_direction_unusable",
    "strong_onshore",
    "tide_out_of_window",
})

_TTL_SECONDS = {"now": 15 * 60, "next_week": 30 * 60, "regions": 30 * 60}
_CLASSIC_TTL_SECONDS = 6 * 60 * 60


def _cache_key(kind: str, sports: Sequence[str], *parts: object) -> str:
    return ":".join((
        "landing",
        f"v{CACHE_VERSION}.{RULE_VERSION}",
        kind,
        ",".join(sorted(sports)),
        *(str(part) for part in parts),
        f"params-{SCORING_PARAMS_VERSION}",
    ))


def _hour_values(hour: dict) -> dict:
    return {
        "wind_kt": hour.get("wind"),
        "gust_kt": hour.get("gust"),
        "wind_dir": hour.get("dir"),
        "swell_m": hour.get("swell"),
        "period_s": hour.get("period"),
        "swell_dir": hour.get("swell_dir"),
        "air": hour.get("air"),
        "sst": hour.get("sst"),
        "tide": None,
        "daylight": hour.get("is_day") is not False,
    }


def _number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def hour_qualifies(hour: dict, sport: str, editorial: dict, params: dict) -> bool:
    """Whether one forecast hour meets the published landing rule for a sport."""
    if hour.get("is_day") is False:
        return False
    wind = _number(hour.get("wind"))
    if sport in WIND_SPORTS:
        if wind is None or not (WIND_MIN_KT <= wind <= WIND_MAX_KT):
            return False
    else:
        swell = _number(hour.get("swell"))
        period = _number(hour.get("period"))
        if swell is None or swell < SURF_MIN_SWELL_M:
            return False
        if period is None or period < SURF_MIN_PERIOD_S:
            return False
        if wind is not None and wind > SURF_MAX_WIND_KT:
            wind_dir = _number(hour.get("dir"))
            facing = _number(editorial.get("facing"))
            offshore = (
                wind_dir is not None
                and facing is not None
                and angular_diff(wind_dir, facing) >= OFFSHORE_MIN_ANGLE_DEG
            )
            if not offshore:
                return False
    _passed, reasons = apply_gates(_hour_values(hour), editorial, sport, params)
    return not any(reason in _BLOCKING_GATES for reason in reasons)


def day_qualifies(day: dict, sport: str, editorial: dict, params: dict) -> bool:
    """A day counts once it holds ``MIN_WINDOW_HOURS`` consecutive good hours."""
    run = 0
    for hour in day.get("hours") or []:
        if isinstance(hour, dict) and hour_qualifies(hour, sport, editorial, params):
            run += 1
            if run >= MIN_WINDOW_HOURS:
                return True
        else:
            run = 0
    return False


@dataclass(frozen=True, slots=True)
class SpotWindows:
    """Per forecast day: does any of the spot's sports qualify (and for how long)."""

    spot_id: uuid.UUID
    name: str
    region_id: uuid.UUID | None
    qualifying_days: tuple[int, ...]
    qualifying_hours: dict[int, int]


def _qualifying_hours(day: dict, sport: str, editorial: dict, params: dict) -> int:
    hours = [
        hour for hour in day.get("hours") or []
        if isinstance(hour, dict) and hour_qualifies(hour, sport, editorial, params)
    ]
    return len(hours)


def _candidates(db: Session, sports: Sequence[str]) -> list[Spot]:
    return list(db.scalars(
        select(Spot)
        .where(Spot.status == PUBLISHED, Spot.sports.overlap(list(sports)))
        .options(selectinload(Spot.region))
    ))


def _spot_days(
    spot: Spot,
    persisted: Sequence[dict] | None,
    *,
    db: Session,
    client: OpenMeteoClient,
    cache: Cache,
) -> list[dict]:
    days = list(persisted or [])
    if not days and provider_fallback_allowed():
        from app.live.service import get_forecast_series

        try:
            series = get_forecast_series(spot.id, FORECAST_DAYS, db=db, client=client, cache=cache)
        except Exception:
            # One unavailable local-dev provider response must not empty the
            # complete landing row.
            return []
        days = list(series.get("days") or [])
    return _with_daylight(days[:FORECAST_DAYS], _spot_coords(spot))


def _compute_windows(
    db: Session,
    spots: Sequence[Spot],
    sports: Sequence[str],
    *,
    client: OpenMeteoClient,
    cache: Cache,
) -> dict[uuid.UUID, SpotWindows]:
    params = {sport: get_params(sport, db) for sport in sports}
    stored = persisted_forecast_days(db, (spot.id for spot in spots))
    result: dict[uuid.UUID, SpotWindows] = {}
    for spot in spots:
        spot_sports = [sport for sport in sports if sport in (spot.sports or [])]
        if not spot_sports:
            continue
        days = _spot_days(spot, stored.get(spot.id), db=db, client=client, cache=cache)
        if not days:
            continue
        editorial = spot_editorial(spot)
        qualifying: list[int] = []
        hours_by_day: dict[int, int] = {}
        for index, day in enumerate(days):
            if not any(day_qualifies(day, sport, editorial, params[sport]) for sport in spot_sports):
                continue
            qualifying.append(index)
            hours_by_day[index] = max(
                _qualifying_hours(day, sport, editorial, params[sport]) for sport in spot_sports
            )
        result[spot.id] = SpotWindows(
            spot_id=spot.id,
            name=spot.name,
            region_id=spot.region_id,
            qualifying_days=tuple(qualifying),
            qualifying_hours=hours_by_day,
        )
    return result


def forecast_windows(
    db: Session,
    *,
    sports: Sequence[str],
    client: OpenMeteoClient,
    cache: Cache,
) -> dict[uuid.UUID, SpotWindows]:
    """Qualifying forecast days for every published spot of ``sports``.

    The ``now`` and ``next_week`` rows and the region row all read this one
    evaluation, so it is cached on its own (as plain JSON) for the shortest
    row lifetime.
    """
    key = _cache_key("windows", sports)
    hit = cache.get(key)
    if isinstance(hit, list):
        try:
            return {
                uuid.UUID(row["spot_id"]): SpotWindows(
                    spot_id=uuid.UUID(row["spot_id"]),
                    name=row["name"],
                    region_id=uuid.UUID(row["region_id"]) if row.get("region_id") else None,
                    qualifying_days=tuple(row["days"]),
                    qualifying_hours={int(day): hours for day, hours in row["hours"].items()},
                )
                for row in hit
            }
        except (KeyError, TypeError, ValueError):
            pass  # an older cache shape: recompute below
    windows = _compute_windows(db, _candidates(db, sports), sports, client=client, cache=cache)
    cache.set(
        key,
        [
            {
                "spot_id": str(item.spot_id),
                "name": item.name,
                "region_id": str(item.region_id) if item.region_id else None,
                "days": list(item.qualifying_days),
                "hours": {str(day): hours for day, hours in item.qualifying_hours.items()},
            }
            for item in windows.values()
        ],
        _TTL_SECONDS["now"],
    )
    return windows


def _rank_for(windows: dict[uuid.UUID, SpotWindows], days: range) -> list[uuid.UUID]:
    """Spots with a qualifying day in ``days``: most days first, then most hours."""
    ranked: list[tuple[int, int, str, uuid.UUID]] = []
    for item in windows.values():
        hit = [day for day in item.qualifying_days if day in days]
        if not hit:
            continue
        hours = sum(item.qualifying_hours.get(day, 0) for day in hit)
        ranked.append((-len(hit), -hours, item.name.casefold(), item.spot_id))
    ranked.sort()
    return [spot_id for *_rest, spot_id in ranked]


def _load_spots(db: Session, ids: Sequence[uuid.UUID]) -> list[Spot]:
    if not ids:
        return []
    by_id = {
        spot.id: spot
        for spot in db.scalars(
            select(Spot).where(Spot.id.in_(list(ids))).options(selectinload(Spot.region))
        )
    }
    return [by_id[spot_id] for spot_id in ids if spot_id in by_id]


def threshold_spots(
    db: Session,
    *,
    surface: RecommendationSurface,
    sports: Sequence[str],
    client: OpenMeteoClient,
    cache: Cache,
    limit: int,
) -> list[Spot]:
    """``now`` / ``next_week`` landing rows under the published threshold rule."""
    if surface not in (RecommendationSurface.NOW, RecommendationSurface.NEXT_WEEK):
        raise ValueError(f"threshold rows serve now and next_week, not {surface.value}")
    key = _cache_key(surface.value, sports, limit)
    hit = cache.get(key)
    if isinstance(hit, list):
        return _load_spots(db, [uuid.UUID(value) for value in hit])

    windows = forecast_windows(db, sports=sports, client=client, cache=cache)
    now_ids = _rank_for(windows, NOW_DAYS)[:limit]
    if surface == RecommendationSurface.NOW:
        ids = now_ids
    else:
        week = _rank_for(windows, NEXT_WEEK_DAYS)
        shown = set(now_ids)
        ids = [spot_id for spot_id in week if spot_id not in shown]
        if len(ids) < min(limit, NEXT_WEEK_MIN):
            # Too few fresh spots: fill up with the strongest repeats rather
            # than showing a near-empty row.
            ids += [spot_id for spot_id in week if spot_id in shown]
        ids = ids[:limit]
    cache.set(key, [str(spot_id) for spot_id in ids], _TTL_SECONDS[surface.value])
    return _load_spots(db, ids)


@dataclass(frozen=True, slots=True)
class RegionWindow:
    region: Region
    spot_count: int
    sports: list[str]
    qualifying_spots: int
    qualifying_days: int


def region_windows(
    db: Session,
    *,
    sports: Sequence[str],
    client: OpenMeteoClient,
    cache: Cache,
    limit: int,
) -> list[RegionWindow]:
    """Regions with the most qualifying forecast days per spot (next ten days)."""
    key = _cache_key("regions", sports, limit)
    hit = cache.get(key)
    rows: list[dict]
    if isinstance(hit, list):
        rows = hit
    else:
        stats = get_region_spot_stats(db)
        eligible = {
            region_id for region_id, stat in stats.items()
            if int(stat.get("spot_count") or 0) >= REGION_MIN_SPOTS
        }
        windows = forecast_windows(db, sports=sports, client=client, cache=cache)
        per_region: dict[uuid.UUID, dict] = {}
        for item in windows.values():
            if item.region_id not in eligible or not item.qualifying_days:
                continue
            entry = per_region.setdefault(item.region_id, {"spots": 0, "spot_days": 0, "days": set()})
            entry["spots"] += 1
            entry["spot_days"] += len(item.qualifying_days)
            entry["days"].update(item.qualifying_days)
        ranked = sorted(
            per_region.items(),
            key=lambda pair: (
                -pair[1]["spot_days"] / max(1, int(stats[pair[0]].get("spot_count") or 1)),
                -pair[1]["spots"],
                str(pair[0]),
            ),
        )
        rows = [
            {
                "region_id": str(region_id),
                "qualifying_spots": entry["spots"],
                "qualifying_days": len(entry["days"]),
                "spot_count": int(stats[region_id].get("spot_count") or 0),
                "sports": sorted(stats[region_id].get("sports") or []),
            }
            for region_id, entry in ranked[:limit]
        ]
        cache.set(key, rows, _TTL_SECONDS["regions"])

    ids = [uuid.UUID(row["region_id"]) for row in rows]
    regions = {
        region.id: region
        for region in db.scalars(
            select(Region).where(Region.id.in_(ids), Region.status == PUBLISHED)
        )
    } if ids else {}
    return [
        RegionWindow(
            region=regions[uuid.UUID(row["region_id"])],
            spot_count=row["spot_count"],
            sports=row["sports"],
            qualifying_spots=row["qualifying_spots"],
            qualifying_days=row["qualifying_days"],
        )
        for row in rows
        if uuid.UUID(row["region_id"]) in regions
    ]


def _daily_seed(*parts: object, today: date) -> int:
    digest = hashlib.sha256(":".join((today.isoformat(), *map(str, parts))).encode()).digest()
    return int.from_bytes(digest[:8], "big")


def editorial_classics(
    db: Session,
    *,
    tier: str,
    sports: Sequence[str],
    weeks: tuple[int, int],
    cache: Cache,
    limit: int,
    today: date | None = None,
) -> list[Spot]:
    """A daily random pick of one tier among spots with a good climatology.

    The forecast plays no part: a spot qualifies when its wind (or, for surf,
    wave) climatology rates at least ``CLASSIC_MIN_COVERAGE`` of the requested
    weeks good. The pick rotates once a day, so the row changes without every
    request reshuffling it (and stays cacheable).
    """
    if tier not in EDITORIAL_TIERS:
        raise ValueError(f"unknown editorial tier: {tier}")
    today = today or datetime.now(timezone.utc).date()
    key = _cache_key("classics", sports, tier, f"{weeks[0]}-{weeks[1]}", limit, today.isoformat())
    hit = cache.get(key)
    if isinstance(hit, list):
        return _load_spots(db, [uuid.UUID(value) for value in hit])

    window = resolve_time_window("season", {"weeks": list(weeks)})
    week_list = window_weeks(window)
    params = {sport: get_params(sport, db) for sport in sports}
    stmt = (
        select(Spot)
        .where(
            Spot.status == PUBLISHED,
            Spot.editorial_classification == tier,
            Spot.sports.overlap(list(sports)),
        )
        .options(selectinload(Spot.region))
        .order_by(Spot.id)
    )
    qualifying: list[Spot] = []
    for spot in db.scalars(stmt):
        spot_sports = [sport for sport in sports if sport in (spot.sports or [])]
        best = 0.0
        for sport in spot_sports:
            scores = spot_week_scores(spot, sport, None, params[sport], db)
            coverage, _intensity = coverage_intensity(scores, week_list, params[sport]["week_good_threshold"])
            best = max(best, coverage)
        if best >= CLASSIC_MIN_COVERAGE:
            qualifying.append(spot)
    rng = random.Random(_daily_seed(tier, *sorted(sports), weeks, today=today))
    picked = rng.sample(qualifying, k=min(limit, len(qualifying)))
    cache.set(key, [str(spot.id) for spot in picked], _CLASSIC_TTL_SECONDS)
    return picked
