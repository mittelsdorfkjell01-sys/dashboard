"""Landing-page rows "Aktuelle Topspots" and "Für nächste Woche vormerken".

The score-based recommendation ranking stays behind the ``forecast_sorting``
decision gate. These two rows do not use it. They apply one fixed, published
rule to the persisted forecast (product decision 2026-12-11):

* A forecast day is *good* for a spot when one of its sports holds the rule
  for ``MIN_WINDOW_HOURS`` consecutive daylight hours:

  - wind sports (kite, windsurf, wing): mean wind ``WIND_MIN_KT``–``WIND_MAX_KT``;
  - surf: swell of at least ``SURF_MIN_SWELL_M`` at a period of at least
    ``SURF_MIN_PERIOD_S``, with wind of at most ``SURF_MAX_WIND_KT`` or offshore.

  The spot's own hard gates (usable wind/swell directions, strong onshore,
  tide window, night) still apply, so a blocked direction never counts.

* ``now`` lists spots with a good day today or tomorrow (days 0–1);
  ``next_week`` spots with at least one good day in days 2–9. A spot may stand
  in both rows, but only when it is good now *and* next week: each row reads
  only its own days.

* Hours already past never count, so "aktuell" means from now on.

* Both rows run best first (left to right): the sum over the row's good days
  of each day's strength, so more good days and stronger days both lift a
  spot. A day's strength is its best ``MIN_WINDOW_HOURS`` window on a 1–2
  scale: 1 at the threshold, 2 from ``WIND_FULL_KT`` / ``SURF_FULL_M`` up.
  The cap keeps a giant swell from outranking every solid wind day
  (2026-12-12). Ties fall to the stronger peak, then the good hours. No score
  is returned or shown; the order is the only thing it decides.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
from typing import Sequence
import uuid

from sqlalchemy import bindparam, select, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Session, load_only, noload, selectinload

from app.live.cache import Cache
from app.live.client import OpenMeteoClient
from app.models import Spot
from app.public_catalog import PUBLISHED
from app.forecast.publisher import MAX_PUBLIC_STALE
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

RULE_VERSION = 2

WIND_SPORTS = ("kitesurf", "windsurf", "wing")
WIND_MIN_KT = 13.0
WIND_MAX_KT = 35.0
SURF_MIN_SWELL_M = 0.8
SURF_MIN_PERIOD_S = 8.0
SURF_MAX_WIND_KT = 12.0
# Strength saturates here: more wind or swell no longer ranks a spot higher.
WIND_FULL_KT = 25.0
SURF_FULL_M = 2.5
# A wind blowing at least this far away from the direction a spot faces is
# offshore; offshore wind cleans up a surf break instead of spoiling it.
OFFSHORE_MIN_ANGLE_DEG = 110.0
MIN_WINDOW_HOURS = 3

FORECAST_DAYS = 10
NOW_DAYS = range(0, 2)
NEXT_WEEK_DAYS = range(2, 10)

# Gate reasons that block a qualifying hour. Strength reasons are left out on
# purpose: the thresholds above replace the sport's scoring band here.
_BLOCKING_GATES = frozenset({
    "night",
    "direction_unusable",
    "swell_direction_unusable",
    "strong_onshore",
    "tide_out_of_window",
})

_TTL_SECONDS = {"now": 15 * 60, "next_week": 30 * 60}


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


def _scaled(value: float, threshold: float, full: float) -> float:
    """1.0 at the threshold, rising linearly to 2.0 at ``full`` and capped there."""
    return 1.0 + min(1.0, max(0.0, (value - threshold) / (full - threshold)))


def _hour_start(hour: dict) -> datetime | None:
    value = hour.get("time")
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def upcoming_hours(day: dict, now: datetime) -> dict:
    """The day without the hours that have already ended."""
    hours = [
        hour for hour in day.get("hours") or []
        if not isinstance(hour, dict)
        or (start := _hour_start(hour)) is None
        or start.timestamp() + 3600 > now.timestamp()
    ]
    return {**day, "hours": hours}


def hour_strength(hour: dict, sport: str, editorial: dict, params: dict) -> float | None:
    """How far one hour clears the rule (1.0 = exactly at the threshold).

    ``None`` when the hour does not meet the rule at all.
    """
    if hour.get("is_day") is False:
        return None
    wind = _number(hour.get("wind"))
    if sport in WIND_SPORTS:
        if wind is None or not (WIND_MIN_KT <= wind <= WIND_MAX_KT):
            return None
        strength = _scaled(wind, WIND_MIN_KT, WIND_FULL_KT)
    else:
        swell = _number(hour.get("swell"))
        period = _number(hour.get("period"))
        if swell is None or swell < SURF_MIN_SWELL_M:
            return None
        if period is None or period < SURF_MIN_PERIOD_S:
            return None
        if wind is not None and wind > SURF_MAX_WIND_KT:
            wind_dir = _number(hour.get("dir"))
            facing = _number(editorial.get("facing"))
            offshore = (
                wind_dir is not None
                and facing is not None
                and angular_diff(wind_dir, facing) >= OFFSHORE_MIN_ANGLE_DEG
            )
            if not offshore:
                return None
        strength = _scaled(swell, SURF_MIN_SWELL_M, SURF_FULL_M)
    _passed, reasons = apply_gates(_hour_values(hour), editorial, sport, params)
    if any(reason in _BLOCKING_GATES for reason in reasons):
        return None
    return strength


def hour_qualifies(hour: dict, sport: str, editorial: dict, params: dict) -> bool:
    """Whether one forecast hour meets the published landing rule for a sport."""
    return hour_strength(hour, sport, editorial, params) is not None


@dataclass(frozen=True, slots=True)
class DayResult:
    """A good day: its strongest window and how many hours sit in good runs."""

    strength: float
    hours: int


def day_result(day: dict, sport: str, editorial: dict, params: dict) -> DayResult | None:
    """The day's strongest ``MIN_WINDOW_HOURS`` window, if it has one at all."""
    best: float | None = None
    good_hours = 0
    run: list[float] = []

    def close_run() -> None:
        nonlocal best, good_hours
        if len(run) >= MIN_WINDOW_HOURS:
            good_hours += len(run)
            for start in range(len(run) - MIN_WINDOW_HOURS + 1):
                window = run[start:start + MIN_WINDOW_HOURS]
                mean = sum(window) / MIN_WINDOW_HOURS
                best = mean if best is None else max(best, mean)
        run.clear()

    for hour in day.get("hours") or []:
        strength = (
            hour_strength(hour, sport, editorial, params) if isinstance(hour, dict) else None
        )
        if strength is None:
            close_run()
        else:
            run.append(strength)
    close_run()
    return None if best is None else DayResult(strength=best, hours=good_hours)


def day_qualifies(day: dict, sport: str, editorial: dict, params: dict) -> bool:
    """A day counts once it holds ``MIN_WINDOW_HOURS`` consecutive good hours."""
    return day_result(day, sport, editorial, params) is not None


# --- precomputed good hours (written by the forecast publisher) ------------
#
# Ranking 800 spots from their forecasts would pull every spot's hourly series
# out of Neon on each row refresh (~36 KB per spot, several GB a day). The
# publisher instead evaluates the rule once per snapshot and stores only the
# good runs in ``forecast_snapshots.internal['landing']``; a row refresh then
# reads a few hundred bytes per spot. Past hours are still dropped at request
# time, so the result equals ``day_result`` over ``upcoming_hours``.

LANDING_RUNS_VERSION = 1


def params_fingerprint(params: dict) -> str:
    """Stable hash of one sport's scoring parameters (a changed row invalidates)."""
    encoded = json.dumps(params, sort_keys=True, default=str, separators=(",", ":"))
    return hashlib.md5(encoded.encode(), usedforsecurity=False).hexdigest()


def good_runs(days: Sequence[dict], sport: str, editorial: dict, params: dict) -> list[list]:
    """Runs of consecutive good hours: ``[day_index, start_epoch, [strength, …]]``.

    Hours inside a run are one hour apart. Runs shorter than the window are
    dropped: removing past hours can only shorten a run, never lengthen it.
    """
    runs: list[list] = []
    for index, day in enumerate(days):
        start: int | None = None
        strengths: list[float] = []

        def close() -> None:
            if start is not None and len(strengths) >= MIN_WINDOW_HOURS:
                runs.append([index, start, list(strengths)])
            strengths.clear()

        for hour in day.get("hours") or []:
            strength = (
                hour_strength(hour, sport, editorial, params) if isinstance(hour, dict) else None
            )
            begins = _hour_start(hour) if isinstance(hour, dict) else None
            if strength is None or begins is None:
                close()
                start = None
                continue
            if not strengths:
                start = int(begins.timestamp())
            strengths.append(round(strength, 3))
        close()
    return runs


def landing_document(
    days: Sequence[dict],
    *,
    coords: tuple[float, float] | None,
    editorial: dict,
    sports: Sequence[str],
    params_by_sport: dict[str, dict],
    inputs_md5: str | None,
) -> dict:
    """What the publisher stores for one snapshot (sports without params are skipped)."""
    prepared = _with_daylight(list(days)[:FORECAST_DAYS], coords)
    return {
        "v": LANDING_RUNS_VERSION,
        "rule": RULE_VERSION,
        "inputs": inputs_md5,
        "params": {
            sport: params_fingerprint(params) for sport, params in params_by_sport.items()
        },
        "sports": {
            sport: runs
            for sport in sports
            if sport in params_by_sport
            and (runs := good_runs(prepared, sport, editorial, params_by_sport[sport]))
        },
    }


def day_results_from_runs(runs: Sequence[Sequence], now: datetime) -> dict[int, DayResult]:
    """``day_result`` per day, rebuilt from stored runs without the past hours."""
    cutoff = now.timestamp()
    best: dict[int, float] = {}
    hours: dict[int, int] = {}
    for day, start, strengths in runs:
        kept = [
            value for offset, value in enumerate(strengths)
            if start + offset * 3600 + 3600 > cutoff
        ]
        if len(kept) < MIN_WINDOW_HOURS:
            continue
        peak = max(
            sum(kept[i:i + MIN_WINDOW_HOURS]) / MIN_WINDOW_HOURS
            for i in range(len(kept) - MIN_WINDOW_HOURS + 1)
        )
        best[day] = max(best.get(day, peak), peak)
        hours[day] = hours.get(day, 0) + len(kept)
    return {day: DayResult(strength=best[day], hours=hours[day]) for day in best}


@dataclass(frozen=True, slots=True)
class SpotWindows:
    """Per good forecast day of a spot: the best result over its sports."""

    spot_id: uuid.UUID
    name: str
    days: dict[int, DayResult]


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


_LANDING_RUNS = text(
    """
    SELECT DISTINCT ON (s.spot_id)
           s.spot_id,
           jsonb_build_object(
               'v', s.internal -> 'landing' -> 'v',
               'rule', s.internal -> 'landing' -> 'rule',
               'inputs', s.internal -> 'landing' -> 'inputs',
               'params', s.internal -> 'landing' -> 'params',
               'sports', coalesce((
                   SELECT jsonb_object_agg(e.key, e.value)
                     FROM jsonb_each(
                              CASE WHEN jsonb_typeof(s.internal -> 'landing' -> 'sports') = 'object'
                                   THEN s.internal -> 'landing' -> 'sports'
                                   ELSE '{}'::jsonb END) AS e(key, value)
                    WHERE e.key = ANY(CAST(:sports AS text[]))
               ), '{}'::jsonb)
           ) AS landing
      FROM forecast_snapshots AS s
     WHERE s.spot_id IN :ids
       AND s.active IS TRUE
       AND s.valid_until >= :cutoff
     ORDER BY s.spot_id, s.generated_at DESC
    """
).bindparams(bindparam("ids", expanding=True, type_=UUID(as_uuid=True)))


def _light_candidates(db: Session, sports: Sequence[str]):
    """Only the columns ranking needs: no descriptions, images or editorial."""
    return db.execute(
        select(Spot.id, Spot.name, Spot.sports, Spot.season_inputs_md5)
        .where(Spot.status == PUBLISHED, Spot.sports.overlap(list(sports)))
    ).all()


def _stored_windows(
    db: Session,
    sports: Sequence[str],
    params: dict[str, dict],
) -> tuple[dict[uuid.UUID, SpotWindows], list[uuid.UUID]]:
    """Windows from the publisher's stored runs, plus the spots that need a rebuild.

    A spot needs a rebuild when its active snapshot predates the stored runs or
    its rule inputs (editorial, facing, variants) or scoring params changed
    since the snapshot was published. Spots without a usable snapshot have no
    forecast at all and are skipped, as before.
    """
    candidates = _light_candidates(db, sports)
    if not candidates:
        return {}, []
    fingerprints = {sport: params_fingerprint(value) for sport, value in params.items()}
    now = datetime.now(timezone.utc)
    rows = db.execute(
        _LANDING_RUNS,
        {
            "ids": [row.id for row in candidates],
            "sports": list(sports),
            "cutoff": now - MAX_PUBLIC_STALE,
        },
    ).all()
    stored = {spot_id: landing for spot_id, landing in rows}
    windows: dict[uuid.UUID, SpotWindows] = {}
    rebuild: list[uuid.UUID] = []
    for row in candidates:
        if row.id not in stored:
            continue
        landing = stored[row.id] or {}
        spot_sports = [sport for sport in sports if sport in (row.sports or [])]
        current = (
            landing.get("v") == LANDING_RUNS_VERSION
            and landing.get("rule") == RULE_VERSION
            and landing.get("inputs") == row.season_inputs_md5
            and all(
                (landing.get("params") or {}).get(sport) == fingerprints[sport]
                for sport in spot_sports
            )
        )
        if not current:
            rebuild.append(row.id)
            continue
        good: dict[int, DayResult] = {}
        for sport in spot_sports:
            for day, result in day_results_from_runs(
                (landing.get("sports") or {}).get(sport) or [], now,
            ).items():
                if day not in good or (result.strength, result.hours) > (
                    good[day].strength, good[day].hours,
                ):
                    good[day] = result
        windows[row.id] = SpotWindows(spot_id=row.id, name=row.name, days=good)
    return windows, rebuild


def _compute_windows(
    db: Session,
    sports: Sequence[str],
    *,
    client: OpenMeteoClient,
    cache: Cache,
) -> dict[uuid.UUID, SpotWindows]:
    params = {sport: get_params(sport, db) for sport in sports}
    if provider_fallback_allowed():
        # Local development without the publisher: rank from live forecasts.
        return _rebuild_windows(
            db, _candidates(db, sports), sports, params, client=client, cache=cache,
        )
    windows, rebuild = _stored_windows(db, sports, params)
    if rebuild:
        spots = list(db.scalars(
            select(Spot)
            .where(Spot.id.in_(rebuild))
            .options(
                load_only(
                    Spot.id, Spot.name, Spot.sports, Spot.location,
                    Spot.editorial, Spot.facing,
                ),
                noload(Spot.weather_profile),
                noload(Spot.content_sources),
            )
        ))
        windows.update(
            _rebuild_windows(db, spots, sports, params, client=client, cache=cache)
        )
    return windows


def _rebuild_windows(
    db: Session,
    spots: Sequence[Spot],
    sports: Sequence[str],
    params: dict[str, dict],
    *,
    client: OpenMeteoClient,
    cache: Cache,
) -> dict[uuid.UUID, SpotWindows]:
    stored = persisted_forecast_days(db, (spot.id for spot in spots))
    now = datetime.now(timezone.utc)
    result: dict[uuid.UUID, SpotWindows] = {}
    for spot in spots:
        spot_sports = [sport for sport in sports if sport in (spot.sports or [])]
        if not spot_sports:
            continue
        days = _spot_days(spot, stored.get(spot.id), db=db, client=client, cache=cache)
        if not days:
            continue
        editorial = spot_editorial(spot)
        good: dict[int, DayResult] = {}
        for index, day in enumerate(days):
            day = upcoming_hours(day, now)
            results = [
                found
                for sport in spot_sports
                if (found := day_result(day, sport, editorial, params[sport])) is not None
            ]
            if results:
                good[index] = max(results, key=lambda item: (item.strength, item.hours))
        result[spot.id] = SpotWindows(spot_id=spot.id, name=spot.name, days=good)
    return result


def forecast_windows(
    db: Session,
    *,
    sports: Sequence[str],
    client: OpenMeteoClient,
    cache: Cache,
) -> dict[uuid.UUID, SpotWindows]:
    """Good forecast days for every published spot of ``sports``.

    Both rows read this one evaluation, so it is cached on its own (as plain
    JSON) for the shorter row lifetime.
    """
    key = _cache_key("windows", sports)
    hit = cache.get(key)
    if isinstance(hit, list):
        try:
            return {
                uuid.UUID(row["spot_id"]): SpotWindows(
                    spot_id=uuid.UUID(row["spot_id"]),
                    name=row["name"],
                    days={
                        int(day): DayResult(strength=float(value[0]), hours=int(value[1]))
                        for day, value in row["days"].items()
                    },
                )
                for row in hit
            }
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            pass  # an older cache shape: recompute below
    windows = _compute_windows(db, sports, client=client, cache=cache)
    cache.set(
        key,
        [
            {
                "spot_id": str(item.spot_id),
                "name": item.name,
                "days": {
                    str(day): [result.strength, result.hours]
                    for day, result in item.days.items()
                },
            }
            for item in windows.values()
        ],
        _TTL_SECONDS["now"],
    )
    return windows


def rank_for(windows: dict[uuid.UUID, SpotWindows], days: range) -> list[uuid.UUID]:
    """Spots with a good day in ``days``, best first.

    Order: summed day strength (more and stronger good days), then the
    strongest single day, then the good hours, then the name (stable).
    """
    ranked: list[tuple[float, float, int, str, uuid.UUID]] = []
    for item in windows.values():
        hit = [result for day, result in item.days.items() if day in days]
        if not hit:
            continue
        total = sum(result.strength for result in hit)
        peak = max(result.strength for result in hit)
        hours = sum(result.hours for result in hit)
        ranked.append((-round(total, 4), -round(peak, 4), -hours, item.name.casefold(), item.spot_id))
    ranked.sort()
    return [entry[-1] for entry in ranked]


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


def select_ids(
    windows: dict[uuid.UUID, SpotWindows],
    surface: RecommendationSurface,
    limit: int,
) -> list[uuid.UUID]:
    """The ordered spot ids of one row (pure; the caching wrapper is below).

    Each row ranks only its own days, so a spot good now but calm next week
    never reaches the next-week row, and one good in both appears in both
    (product decision 2026-12-11).
    """
    days = NOW_DAYS if surface == RecommendationSurface.NOW else NEXT_WEEK_DAYS
    return rank_for(windows, days)[:limit]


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
    ids = select_ids(windows, surface, limit)
    cache.set(key, [str(spot_id) for spot_id in ids], _TTL_SECONDS[surface.value])
    return _load_spots(db, ids)
