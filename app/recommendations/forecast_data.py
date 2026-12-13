"""Bounded forecast reads for recommendation ranking.

Public recommendation requests must never fan out to weather providers.  The
forecast publisher already persists one active, serving-ready snapshot per
spot; ranking reads those snapshots in one query and treats missing/stale rows
as unavailable.  Local development may still use the legacy live fallback so
the small seed catalogue remains useful without running the publisher worker.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Iterable
import uuid

from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Session

from app.config import get_settings
from app.forecast.publisher import MAX_PUBLIC_STALE

# The only hourly keys ranking reads (engine, landing, multisport, service).
# A full snapshot is ~0.6 MB per spot, nearly all of it per-hour provenance and
# wave decomposition; Neon bills every byte that leaves the database, so the
# hours are cut down to these keys inside Postgres before rows are sent.
RANKING_HOUR_KEYS = (
    "time", "is_day", "wind", "gust", "dir",
    "swell", "period", "swell_dir", "air", "sst",
)

_RANKING_DAYS = text(
    """
    SELECT s.spot_id,
           (SELECT jsonb_agg(
                       CASE WHEN jsonb_typeof(d.value -> 'hours') = 'array'
                            THEN jsonb_set(d.value, '{hours}', (
                                SELECT coalesce(jsonb_agg(
                                           CASE WHEN jsonb_typeof(h.value) = 'object'
                                                THEN (SELECT coalesce(jsonb_object_agg(f.key, f.value), '{}'::jsonb)
                                                        FROM jsonb_each(h.value) AS f
                                                       WHERE f.key = ANY(CAST(:keep AS text[])))
                                                ELSE h.value END
                                           ORDER BY h.ordinality), '[]'::jsonb)
                                FROM jsonb_array_elements(d.value -> 'hours')
                                     WITH ORDINALITY AS h(value, ordinality)))
                            ELSE d.value END
                       ORDER BY d.ordinality)
              FROM jsonb_array_elements(s.payload -> 'days')
                   WITH ORDINALITY AS d(value, ordinality)
             WHERE jsonb_typeof(s.payload -> 'days') = 'array') AS days
      FROM forecast_snapshots AS s
     WHERE s.spot_id IN :ids
       AND s.active IS TRUE
       AND s.valid_until >= :cutoff
     ORDER BY s.generated_at DESC
    """
).bindparams(bindparam("ids", expanding=True, type_=UUID(as_uuid=True)))


def provider_fallback_allowed() -> bool:
    """Only local databases may fetch provider data on the request path."""
    return get_settings().database_target == "local"


def persisted_forecast_days(
    db: Session,
    spot_ids: Iterable[uuid.UUID],
    *,
    now: datetime | None = None,
) -> dict[uuid.UUID, list[dict]]:
    """Load usable active forecast days for many spots with one DB query."""
    ids = list(dict.fromkeys(spot_ids))
    if not ids:
        return {}
    instant = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    cutoff = instant - MAX_PUBLIC_STALE
    rows = db.execute(
        _RANKING_DAYS,
        {"ids": ids, "cutoff": cutoff, "keep": list(RANKING_HOUR_KEYS)},
    ).all()
    result: dict[uuid.UUID, list[dict]] = {}
    for spot_id, days in rows:
        # Defensive first-row-wins ordering also survives historical databases
        # that predate the one-active-snapshot invariant.
        if spot_id in result or not isinstance(days, list):
            continue
        usable = [day for day in days if isinstance(day, dict) and day.get("hours")]
        if usable:
            result[spot_id] = usable
    return result
