"""Precomputed season scores: the climatology histograms reduced once per spot.

Ranking a catalogue over the season used to rebuild every spot's 52 weekly
scores from its ~85 KB histogram record on every request. That works for 46
spots and not for thousands. This module stores the result instead:

* ``spot_season_index`` holds, per spot × scoring key × profile key, the
  weekly ``pct_usable`` and ``gut_anteil`` (as integers × 10 000; the scorer
  rounds both to 4 decimals, so the round trip is exact).
* A row is used only while it is *fresh*: built from the current climatology
  (``spot_climatology.data_md5``), the current spot inputs
  (``spots.season_inputs_md5``) and the current scoring params (``params_md5``).
  Postgres maintains both md5 columns itself, so freshness is checked in SQL.
* Anything without a fresh row (a personal rider band nobody precomputed, a
  spot edited a second ago) falls back to the histograms, i.e. to exactly the
  old computation. The index can make a request cheaper, never different.

Scoring keys: a bare sport (``kitesurf``) is scored on the shared editorial
(:func:`spot_editorial`), ``v:<variant>`` on the variant overlay
(:func:`variant_editorial`). Profile keys: ``""`` for no profile, else a hash
of the fields the rule engine reads (level, personal wind band).
"""

from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass
from typing import Any, Iterable, Sequence

from sqlalchemy import bindparam, delete, select, text
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Session, object_session

from app.scoring.climatology import evaluate_week_cells
from app.scoring.context import (
    scoring_sport,
    spot_editorial,
    variant_editorial,
    variant_is_offered,
)

N_WEEKS = 52
SCALE = 10_000
VARIANT_PREFIX = "v:"
_BAND_KEYS = ("min_kt", "max_kt", "ideal_lo_kt", "ideal_hi_kt")
_READER_KEY = "season_index_reader"


# --- keys ------------------------------------------------------------------

def profile_key(profile: dict | None) -> str:
    """Key of the profile fields the climatology rule engine reads.

    Gates and magnitude grading read ``level`` and ``personal_band``
    (min/max/ideal band; the gust tolerance never applies to a histogram cell,
    which has no gust value). Whether the band dict is non-empty matters on its
    own: a non-empty band replaces the level offsets in the grading.
    """
    p = profile or {}
    level = p.get("level")
    band = p.get("personal_band") or {}
    if not level and not band:
        return ""
    payload = {
        "level": level,
        "band_present": bool(band),
        "band": {
            k: (None if band[k] is None else float(band[k]))
            for k in _BAND_KEYS
            if k in band
        },
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return "p:" + hashlib.md5(encoded.encode("utf-8")).hexdigest()


def params_md5(params: dict) -> str:
    encoded = json.dumps(params, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.md5(encoded.encode("utf-8")).hexdigest()


def sport_key(sport: str) -> str:
    return sport


def variant_key(variant: str) -> str:
    return VARIANT_PREFIX + variant


def _q(value: float) -> int:
    return int(round(value * SCALE))


def _dq(value: int | None) -> float | None:
    return None if value is None else value / SCALE


# --- computation (the exact old path) --------------------------------------

def compute_week_arrays(
    climatology: dict | None,
    editorial: dict,
    profile: dict | None,
    sport: str,
    params: dict,
    memo: dict | None = None,
) -> tuple[list[float | None], list[float | None]] | None:
    """``(pct_usable, gut_anteil)`` per week 1..52 from the histograms.

    ``None`` when the record has no weeks. A week absent from the record is
    ``None`` in both lists. If a week number occurs twice, the first entry
    wins, matching ``_week_entry`` (and hence the per-week scorer).
    """
    weeks = (climatology or {}).get("weeks") if isinstance(climatology, dict) else None
    if not weeks:
        return None
    usable: list[float | None] = [None] * N_WEEKS
    good: list[float | None] = [None] * N_WEEKS
    memo = {} if memo is None else memo
    for entry in weeks:
        week = entry.get("week")
        if not isinstance(week, int) or not 1 <= week <= N_WEEKS:
            continue
        if usable[week - 1] is not None:
            continue
        res = evaluate_week_cells(entry, editorial, profile, sport, params, memo)
        usable[week - 1] = res["pct_usable"]
        good[week - 1] = res["gut_anteil"]
    return usable, good


# --- what to precompute ----------------------------------------------------

def _scorable_sports() -> list[str]:
    from app.scoring.params import SCORING_PARAMS_V1

    return list(SCORING_PARAMS_V1)


def standard_profiles(db: Any, sport: str, params: dict) -> list[dict | None]:
    """The profiles public requests use: none, each level, and the default rider.

    The default rider (anonymous kitesurf search) is merged exactly the way
    ``RiderUtilityScorer`` merges it, with and without a level override.
    """
    from app.admin.constants import LEVELS

    profiles: list[dict | None] = [None] + [{"level": level} for level in LEVELS]
    if sport in (params.get("default_rider") or {}):
        from app.recommendations.service import _profile_for_scoring
        from app.scoring.rider.resolve import resolve_rider

        rider_profile = _profile_for_scoring(resolve_rider(db, None, sport))
        profiles.append(rider_profile)
        profiles.extend({**rider_profile, "level": level} for level in LEVELS)
    seen: set[str] = set()
    unique: list[dict | None] = []
    for profile in profiles:
        key = profile_key(profile)
        if key not in seen:
            seen.add(key)
            unique.append(profile)
    return unique


@dataclass(frozen=True)
class _Target:
    key: str
    sport: str
    editorial: dict


def scoring_keys(spot: Any) -> dict[str, str]:
    """Index keys and parameter sports materialized by the builder."""
    sports = _scorable_sports()
    keys = {sport_key(sport): sport for sport in sports}
    for variant in sorted(getattr(spot, "variant_conditions", None) or {}):
        sport = scoring_sport(variant)
        if sport in sports and variant_is_offered(spot, variant):
            keys[variant_key(variant)] = sport
    return keys


def _targets(spot: Any) -> list[_Target]:
    return [
        _Target(key, sport, variant_editorial(spot, key.removeprefix(VARIANT_PREFIX))
                if key.startswith(VARIANT_PREFIX) else spot_editorial(spot))
        for key, sport in scoring_keys(spot).items()
    ]


class _ParamsCache:
    def __init__(self, db: Any) -> None:
        self.db = db
        self._params: dict[str, dict] = {}
        self._profiles: dict[str, list[dict | None]] = {}

    def params(self, sport: str) -> dict:
        if sport not in self._params:
            from app.scoring.params import get_params

            self._params[sport] = get_params(sport, self.db)
        return self._params[sport]

    def profiles(self, sport: str) -> list[dict | None]:
        if sport not in self._profiles:
            self._profiles[sport] = standard_profiles(self.db, sport, self.params(sport))
        return self._profiles[sport]


# --- build -----------------------------------------------------------------

def rebuild_spot(db: Session, spot: Any, *, cache: _ParamsCache | None = None) -> int:
    """Replace a spot's index rows. Returns the number of rows written.

    Does not commit. A spot without climatology just loses its rows.
    """
    from app.models.spot_climatology import SpotClimatology, SpotSeasonIndex

    cache = cache or _ParamsCache(db)
    db.flush()  # make the generated md5 columns current
    db.execute(delete(SpotSeasonIndex).where(SpotSeasonIndex.spot_id == spot.id))
    # Read each fingerprint together with its source, including for previously loaded rows.
    record = db.get(SpotClimatology, spot.id, populate_existing=True)
    if record is None or not isinstance(record.data, dict) or not record.data.get("weeks"):
        return 0
    db.refresh(spot, ["editorial", "variant_conditions", "facing", "season_inputs_md5"])
    rows = []
    for target in _targets(spot):
        params = cache.params(target.sport)
        pmd5 = params_md5(params)
        for profile in cache.profiles(target.sport):
            arrays = compute_week_arrays(
                record.data, target.editorial, profile, target.sport, params
            )
            if arrays is None:
                continue
            usable, good = arrays
            rows.append(
                {
                    "spot_id": spot.id,
                    "scoring_key": target.key,
                    "profile_key": profile_key(profile),
                    "usable": [None if v is None else _q(v) for v in usable],
                    "good": [None if v is None else _q(v) for v in good],
                    "spot_inputs_md5": spot.season_inputs_md5,
                    "climatology_md5": record.data_md5,
                    "params_md5": pmd5,
                }
            )
    if rows:
        db.execute(SpotSeasonIndex.__table__.insert(), rows)
    _reset_reader(db)
    return len(rows)


def stale_spot_ids(db: Session) -> list[uuid.UUID]:
    """Spots whose index rows are missing, stale, or orphaned.

    Stale means: built from another climatology, other spot inputs or other
    scoring params than today's. Orphaned means rows for a spot that no longer
    has a climatology.
    """
    cache = _ParamsCache(db)
    current = {sport: params_md5(cache.params(sport)) for sport in _scorable_sports()}
    from app.admin.constants import VARIANT_KEYS

    hashes = dict(current)
    for variant in VARIANT_KEYS:
        sport = scoring_sport(variant)
        if sport in current:
            hashes[variant_key(variant)] = current[sport]
    rows = db.execute(
        text(
            """
            SELECT s.id
            FROM spots s
            JOIN spot_climatology c ON c.spot_id = s.id
            WHERE NOT EXISTS (
                SELECT 1 FROM spot_season_index i WHERE i.spot_id = s.id
            ) OR EXISTS (
                SELECT 1 FROM spot_season_index i
                WHERE i.spot_id = s.id
                  AND (i.spot_inputs_md5 <> s.season_inputs_md5
                       OR i.climatology_md5 <> c.data_md5)
            )
            UNION
            SELECT i.spot_id FROM spot_season_index i
            LEFT JOIN spot_climatology c ON c.spot_id = i.spot_id
            WHERE c.spot_id IS NULL
               OR i.params_md5 IS DISTINCT FROM
                  (CAST(:hashes AS jsonb) ->> i.scoring_key)
            """
        ),
        {"hashes": json.dumps(hashes)},
    ).scalars().all()
    return sorted(rows, key=str)


def rebuild(db: Session, spot_ids: Iterable[uuid.UUID] | None = None, *, commit_every: int = 20) -> dict:
    """Rebuild the given spots (default: every stale one). Commits in batches."""
    from app.models import Spot

    ids = list(spot_ids) if spot_ids is not None else stale_spot_ids(db)
    cache = _ParamsCache(db)
    written = 0
    for start in range(0, len(ids), commit_every):
        chunk = ids[start:start + commit_every]
        spots = db.scalars(
            select(Spot)
            .where(Spot.id.in_(chunk))
        ).all()
        for spot in spots:
            written += rebuild_spot(db, spot, cache=cache)
        # Rows of spots that were deleted meanwhile vanish via ON DELETE CASCADE.
        db.commit()
    return {"spots": len(ids), "rows": written}


def rebuild_spot_safely(db: Session, spot: Any) -> None:
    """Rebuild one spot after an edit; never fail the caller's request.

    On error the rows are left as they are. They are then stale, so readers
    fall back to the histograms and the next scheduled rebuild repairs them.
    """
    import logging

    try:
        with db.begin_nested():
            rebuild_spot(db, spot)
    except Exception:  # pragma: no cover - defensive
        logging.getLogger(__name__).exception("season index rebuild failed for %s", spot.id)


# --- read ------------------------------------------------------------------

@dataclass(frozen=True)
class IndexHit:
    """``kind`` is ``none`` (no climatology), ``row`` (fresh) or ``miss``."""

    kind: str
    usable: tuple[float | None, ...] = ()
    good: tuple[float | None, ...] = ()


_NONE = IndexHit("none")
_MISS = IndexHit("miss")


class _Reader:
    """Per-session cache. A miss for one spot loads the same key for every
    spot already in the session, so ranking N spots costs one query."""

    def __init__(self) -> None:
        self.hits: dict[tuple[uuid.UUID, str, str, str], IndexHit] = {}

    def lookup(self, db: Session, spot: Any, key: str, pkey: str, pmd5: str) -> IndexHit:
        cache_key = (spot.id, key, pkey, pmd5)
        hit = self.hits.get(cache_key)
        if hit is not None:
            return hit
        ids = {spot.id}
        from app.models import Spot

        for obj in list(db.identity_map.values()):
            if isinstance(obj, Spot) and obj.id is not None:
                if (obj.id, key, pkey, pmd5) not in self.hits:
                    ids.add(obj.id)
        rows = db.execute(
            text(
                """
                SELECT s.id,
                       c.spot_id IS NOT NULL AS has_clim,
                       i.usable,
                       i.good,
                       (i.spot_id IS NOT NULL
                        AND i.spot_inputs_md5 = s.season_inputs_md5
                        AND i.climatology_md5 = c.data_md5
                        AND i.params_md5 = :pmd5) AS fresh
                FROM spots s
                LEFT JOIN spot_climatology c ON c.spot_id = s.id
                LEFT JOIN spot_season_index i
                       ON i.spot_id = s.id AND i.scoring_key = :key AND i.profile_key = :pkey
                WHERE s.id = ANY(:ids)
                """
            ).bindparams(bindparam("ids", type_=ARRAY(_uuid_type()))),
            {"ids": list(ids), "key": key, "pkey": pkey, "pmd5": pmd5},
        ).all()
        for spot_id, has_clim, usable, good, fresh in rows:
            if not has_clim:
                value = _NONE
            elif fresh:
                value = IndexHit(
                    "row",
                    tuple(_dq(v) for v in usable),
                    tuple(_dq(v) for v in good),
                )
            else:
                value = _MISS
            self.hits[(spot_id, key, pkey, pmd5)] = value
        return self.hits.get(cache_key, _MISS)


def _uuid_type():
    from sqlalchemy.dialects.postgresql import UUID

    return UUID(as_uuid=True)


def _reader(db: Session) -> _Reader:
    reader = db.info.get(_READER_KEY)
    if reader is None:
        reader = _Reader()
        db.info[_READER_KEY] = reader
    return reader


def _reset_reader(db: Session) -> None:
    db.info.pop(_READER_KEY, None)


def _session_of(spot: Any) -> Session | None:
    try:
        session = object_session(spot)
    except Exception:  # not an ORM instance (pure-function tests pass stand-ins)
        return None
    if session is None or getattr(spot, "id", None) is None:
        return None
    return session


def week_arrays(
    spot: Any,
    *,
    sport: str,
    profile: dict | None,
    params: dict,
    variant: str | None = None,
) -> tuple[Sequence[float | None], Sequence[float | None]] | None:
    """``(pct_usable, gut_anteil)`` per week for one spot, from the index.

    Same contract as :func:`compute_week_arrays` on the spot's histograms:
    ``None`` when there is no climatology (or no weeks). Uses the index when a
    fresh row exists and the histograms otherwise.
    """
    key = variant_key(variant) if variant else sport_key(sport)
    session = _session_of(spot)
    if session is not None:
        hit = _reader(session).lookup(session, spot, key, profile_key(profile), params_md5(params))
        if hit.kind == "none":
            return None
        if hit.kind == "row":
            return hit.usable, hit.good
    editorial = variant_editorial(spot, variant) if variant else spot_editorial(spot)
    return compute_week_arrays(
        getattr(spot, "climatology", None), editorial, profile, sport, params
    )


# --- SQL ranking -----------------------------------------------------------

def _params_values(db: Session) -> tuple[str, dict]:
    """A ``VALUES`` list of (sport, threshold, params_md5) and its binds."""
    cache = _ParamsCache(db)
    parts, binds = [], {}
    for n, sport in enumerate(_scorable_sports()):
        params = cache.params(sport)
        parts.append(f"(CAST(:ps{n} AS text), CAST(:pt{n} AS float8), CAST(:pm{n} AS text))")
        binds[f"ps{n}"] = sport
        binds[f"pt{n}"] = float(params["week_good_threshold"])
        binds[f"pm{n}"] = params_md5(params)
    return ", ".join(parts), binds


def rank_window_candidates(
    db: Session,
    *,
    sport: str | None,
    profile: dict | None,
    weeks: Sequence[int],
    region_id: Any = None,
    limit: int | None = None,
    margin: int = 50,
) -> tuple[list[tuple[uuid.UUID, tuple[float | None, ...] | None]], list[uuid.UUID]]:
    """Prefilter published spots for a coverage-first window ranking in SQL.

    Returns ``(scored, fallback)``. ``scored`` holds ``(spot_id, pct_usable
    curve)`` for the SQL-ordered top ``limit + margin`` spots with a fresh row
    or without climatology (curve ``None``: scores 0). ``fallback`` holds every
    candidate whose row is missing or stale; the caller scores those from the
    histograms. The caller then recomputes exact coverage/intensity in Python
    and applies the final order, so SQL only decides which rows travel.
    """
    values_sql, binds = _params_values(db)
    filters = ["s.status = 'published'"]
    if sport:
        filters.append("CAST(:sport AS varchar) = ANY(s.sports)")
        binds["sport"] = sport
    if region_id is not None:
        filters.append("s.region_id = :region_id")
        binds["region_id"] = region_id
    binds.update(
        {
            "sport_or_null": sport,
            "pkey": profile_key(profile),
            "weeks": [int(w) for w in weeks if 1 <= int(w) <= N_WEEKS],
        }
    )
    if not binds["weeks"]:
        binds["weeks"] = list(range(1, N_WEEKS + 1))
    limit_sql = ""
    if limit is not None:
        limit_sql = "LIMIT :row_limit"
        binds["row_limit"] = int(limit) + margin
    sql = f"""
        WITH params(sport, thr, pmd5) AS (VALUES {values_sql}),
        cand AS (
            SELECT s.id, s.name,
                   COALESCE(CAST(:sport_or_null AS varchar), s.sports[1]) AS sp,
                   s.season_inputs_md5, c.data_md5
            FROM spots s
            LEFT JOIN spot_climatology c ON c.spot_id = s.id
            WHERE {' AND '.join(filters)}
        ),
        joined AS (
            SELECT cand.id, cand.name, cand.data_md5 IS NOT NULL AS has_clim,
                   p.thr, i.usable,
                   (i.spot_id IS NOT NULL
                    AND i.spot_inputs_md5 = cand.season_inputs_md5
                    AND i.climatology_md5 = cand.data_md5
                    AND i.params_md5 = p.pmd5) AS fresh
            FROM cand
            LEFT JOIN params p ON p.sport = cand.sp
            LEFT JOIN spot_season_index i
                   ON i.spot_id = cand.id AND i.scoring_key = cand.sp
                  AND i.profile_key = :pkey
        ),
        scored AS (
            SELECT id, name, has_clim, fresh, usable,
                   CASE WHEN has_clim AND fresh THEN (
                       SELECT avg(CASE WHEN COALESCE(usable[w], 0) / 10000.0 >= thr
                                       THEN 1.0 ELSE 0.0 END)
                       FROM unnest(CAST(:weeks AS int[])) AS w) ELSE 0 END AS cov,
                   CASE WHEN has_clim AND fresh THEN (
                       SELECT avg(COALESCE(usable[w], 0) / 10000.0)
                       FROM unnest(CAST(:weeks AS int[])) AS w) ELSE 0 END AS inten
            FROM joined
        )
        (SELECT id, usable, has_clim, false AS needs_fallback FROM scored
         WHERE NOT has_clim OR fresh
         ORDER BY round(CAST(cov AS numeric), 4) DESC,
                  round(CAST(inten AS numeric), 4) DESC,
                  name COLLATE "C"
         {limit_sql})
        UNION ALL
        (SELECT id, NULL, has_clim, true FROM scored WHERE has_clim AND NOT fresh)
    """
    rows = db.execute(text(sql), binds).all()
    scored: list[tuple[uuid.UUID, tuple[float | None, ...] | None]] = []
    fallback: list[uuid.UUID] = []
    for spot_id, usable, has_clim, needs_fallback in rows:
        if needs_fallback:
            fallback.append(spot_id)
        elif has_clim:
            scored.append((spot_id, tuple(_dq(v) for v in usable)))
        else:
            scored.append((spot_id, None))
    return scored, fallback


def region_window_series(
    db: Session,
    *,
    sport: str | None,
    profile: dict | None,
) -> tuple[dict[uuid.UUID, list[float]], dict[uuid.UUID, list[uuid.UUID]]]:
    """Per published region: the best published spot's ``pct_usable`` per week.

    Returns ``(series, fallback)``: ``series`` from fresh rows only (regions
    without any fresh row are absent), ``fallback`` = region → spot ids whose
    row is missing or stale. The caller merges the fallback spots' curves.
    """
    values_sql, binds = _params_values(db)
    binds.update({"sport_or_null": sport, "pkey": profile_key(profile)})
    # region_score_series scores a region's spots unfiltered by sport.
    sql = f"""
        WITH params(sport, thr, pmd5) AS (VALUES {values_sql}),
        cand AS (
            SELECT s.id, s.region_id,
                   COALESCE(CAST(:sport_or_null AS varchar), s.sports[1]) AS sp,
                   s.season_inputs_md5, c.data_md5
            FROM spots s
            JOIN regions r ON r.id = s.region_id AND r.status = 'published'
            LEFT JOIN spot_climatology c ON c.spot_id = s.id
            WHERE s.status = 'published'
        ),
        joined AS (
            SELECT cand.id, cand.region_id, cand.data_md5 IS NOT NULL AS has_clim, i.usable,
                   (i.spot_id IS NOT NULL
                    AND i.spot_inputs_md5 = cand.season_inputs_md5
                    AND i.climatology_md5 = cand.data_md5
                    AND i.params_md5 = p.pmd5) AS fresh
            FROM cand
            LEFT JOIN params p ON p.sport = cand.sp
            LEFT JOIN spot_season_index i
                   ON i.spot_id = cand.id AND i.scoring_key = cand.sp
                  AND i.profile_key = :pkey
        )
        SELECT region_id, NULL::uuid AS spot_id,
               (SELECT array_agg(m ORDER BY w) FROM (
                    SELECT w, max(COALESCE(j2.usable[w], 0)) AS m
                    FROM joined j2, generate_series(1, 52) AS w
                    WHERE j2.region_id = j.region_id AND j2.has_clim AND j2.fresh
                    GROUP BY w) t) AS series
        FROM joined j
        WHERE j.has_clim AND j.fresh
        GROUP BY region_id
        UNION ALL
        SELECT region_id, id, NULL FROM joined WHERE has_clim AND NOT fresh
    """
    series: dict[uuid.UUID, list[float]] = {}
    fallback: dict[uuid.UUID, list[uuid.UUID]] = {}
    for region_id, spot_id, values in db.execute(text(sql), binds).all():
        if spot_id is None:
            series[region_id] = [v / SCALE for v in values]
        else:
            fallback.setdefault(region_id, []).append(spot_id)
    return series, fallback
