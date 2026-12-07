"""Public score-private recommendation lists."""

from __future__ import annotations

from datetime import date
import time
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.account.deps import optional_account
from app.api._http_cache import set_recommendation_cache
from app.api.spots import _safe_summaries
from app.db.session import get_db
from app.live.cache import Cache
from app.live.client import OpenMeteoClient
from app.live.deps import get_cache, get_om_client
from app.models import AppUser, RiderProfile, RiderSportProfile
from app.recommendations.multisport import (
    AGGREGATE_SPORTS,
    SCORED_SPORTS,
    scored_recommendations,
)
from app.recommendations.landing import (
    EDITORIAL_TIERS,
    editorial_classics,
    region_windows,
    threshold_spots,
)
from app.recommendations.service import RecommendationSurface, bucket_location, catalog_discovery, recommendations
from app.weather.decision_gates import capability_status
from app.schemas import LandingRegion, RegionRead, SpotSummary
from app.scoring.rider.resolve import resolve_rider
from sqlalchemy import select

router = APIRouter(tags=["recommendations"])

# "all" is the logged-out cross-sport aggregate; the rest name a single sport.
AGGREGATE_SPORT = "all"
ALLOWED_SPORTS = {"kitesurf", *SCORED_SPORTS, AGGREGATE_SPORT}


def _rider_level(db: Session, account: AppUser | None, sport: str) -> str | None:
    """The signed-in rider's level for ``sport`` (shifts the ideal band), if any."""
    if account is None:
        return None
    base = db.scalar(select(RiderProfile).where(RiderProfile.app_user_id == account.id))
    if base is None:
        return None
    sport_profile = db.scalar(
        select(RiderSportProfile).where(
            RiderSportProfile.rider_profile_id == base.id,
            RiderSportProfile.sport == sport,
        )
    )
    return sport_profile.level if sport_profile else None


def _weeks(value: str | None) -> tuple[int, int] | None:
    if value is None:
        return None
    try:
        start, end = (int(part) for part in value.split("-", 1))
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="weeks must be 'start-end'")
    if not (1 <= start <= 52 and 1 <= end <= 52):
        raise HTTPException(status_code=422, detail="weeks must be between 1 and 52")
    return start, end


def _upcoming_weeks(today: date | None = None, span: int = 4) -> tuple[int, int]:
    """The current ISO week and the ``span`` weeks after it (capped at 52)."""
    week = min(52, (today or date.today()).isocalendar().week)
    return week, min(52, week + span)


def _sports_for(sport: str) -> tuple[str, ...]:
    return AGGREGATE_SPORTS if sport == AGGREGATE_SPORT else (sport,)


@router.get("/recommendations/regions", response_model=list[LandingRegion])
def get_recommended_regions(
    response: Response,
    sport: str = Query(default=AGGREGATE_SPORT),
    limit: int = Query(default=5, ge=1, le=12),
    db: Session = Depends(get_db),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> list[LandingRegion]:
    """Regions whose spots meet the published landing rule on the most days.

    Same transparent threshold as the ``now``/``next_week`` landing rows, over
    the full ten-day forecast; no score is returned.
    """
    started = time.perf_counter()
    if sport not in ALLOWED_SPORTS:
        raise HTTPException(status_code=422, detail="unsupported sport")
    rows = region_windows(db, sports=_sports_for(sport), client=client, cache=cache, limit=limit)
    response.headers["X-Surfwinddata-Decision-Mode"] = "forecast-threshold"
    set_recommendation_cache(response, private=False)
    response.headers["Server-Timing"] = (
        f'recommendations;dur={(time.perf_counter() - started) * 1000:.1f}'
    )
    return [
        LandingRegion(
            **RegionRead.from_orm_region(
                row.region, spot_count=row.spot_count, sports=row.sports
            ).model_dump(),
            qualifying_spots=row.qualifying_spots,
            qualifying_days=row.qualifying_days,
        )
        for row in rows
    ]


@router.get("/recommendations", response_model=list[SpotSummary])
def get_recommendations(
    response: Response,
    sport: str = Query(default="kitesurf"),
    surface: RecommendationSurface = Query(default=RecommendationSurface.NOW),
    region_id: uuid.UUID | None = Query(default=None),
    month: int | None = Query(default=None, ge=1, le=12),
    weeks: str | None = Query(default=None),
    lat: float | None = Query(default=None, ge=-90, le=90),
    lon: float | None = Query(default=None, ge=-180, le=180),
    limit: int = Query(default=12, ge=1, le=24),
    personalized: bool = Query(default=True),
    tier: str | None = Query(default=None),
    db: Session = Depends(get_db),
    account: AppUser | None = Depends(optional_account),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> list[SpotSummary]:
    """Return existing spot cards in personalized order, without score fields."""
    started = time.perf_counter()
    if sport not in ALLOWED_SPORTS:
        raise HTTPException(status_code=422, detail="unsupported sport")
    if surface == RecommendationSurface.REGION and region_id is None:
        raise HTTPException(status_code=422, detail="region_id is required for the region surface")
    if surface != RecommendationSurface.REGION and region_id is not None:
        raise HTTPException(status_code=422, detail="region_id is only valid for the region surface")
    if surface != RecommendationSurface.SEASON and (month is not None or weeks is not None):
        raise HTTPException(status_code=422, detail="month and weeks are only valid for the season surface")
    if month is not None and weeks is not None:
        raise HTTPException(status_code=422, detail="choose month or weeks")
    if (lat is None) != (lon is None):
        raise HTTPException(status_code=422, detail="lat and lon must be supplied together")
    if tier is not None and surface != RecommendationSurface.SEASON:
        raise HTTPException(status_code=422, detail="tier is only valid for the season surface")
    if tier is not None and tier not in EDITORIAL_TIERS:
        raise HTTPException(status_code=422, detail="unsupported tier")

    if tier is not None:
        # Editorial classics (landing, under the map): a daily random pick of
        # one tier among spots whose climatology is good for the weeks asked;
        # the current forecast plays no part.
        rows = editorial_classics(
            db,
            tier=tier,
            sports=_sports_for(sport),
            weeks=_weeks(weeks) or _upcoming_weeks(),
            cache=cache,
            limit=limit,
        )
        response.headers["X-Surfwinddata-Decision-Mode"] = "climatology-editorial"
        set_recommendation_cache(response, private=False)
        response.headers["Server-Timing"] = (
            f'recommendations;dur={(time.perf_counter() - started) * 1000:.1f}'
        )
        return _safe_summaries(rows, db)

    # An explicit `personalized=false` (the "Personalisierung ignorieren"
    # toggle) ranks a signed-in visitor exactly like a logged-out one: no
    # profile, and the shared edge-cacheable variant.
    effective_account = account if personalized else None

    # Current-condition ordering is a product decision, not merely a forecast
    # display. It stays fail-closed until evidence exists for this exact sport,
    # region and horizon. The fallback is transparent catalogue order and never
    # performs provider I/O.
    if surface != RecommendationSurface.SEASON:
        horizon = "48_240h" if surface == RecommendationSurface.NEXT_WEEK else "0_48h"
        gate_sport = sport if sport != AGGREGATE_SPORT else "all"
        gate = capability_status(
            db, "forecast_sorting", sport=gate_sport,
            region_id=region_id, horizon_bucket=horizon,
        )
        response.headers["X-Surfwinddata-Decision-Mode"] = (
            "forecast-gated" if gate["ready"] else "catalog-manual"
        )
        if gate["ready"]:
            response.headers["X-Surfwinddata-Gate-Evidence"] = ",".join(gate["evidence_ids"])
        elif surface in (RecommendationSurface.NOW, RecommendationSurface.NEXT_WEEK):
            # The score ranking stays gated. The landing rows instead apply the
            # published threshold rule (product decision 2026-12-07): a spot
            # appears because the forecast shows those values, nothing more.
            rows = threshold_spots(
                db, surface=surface, sports=_sports_for(sport),
                client=client, cache=cache, limit=limit,
            )
            response.headers["X-Surfwinddata-Decision-Mode"] = "forecast-threshold"
            set_recommendation_cache(response, private=False)
            response.headers["Server-Timing"] = (
                f'recommendations;dur={(time.perf_counter() - started) * 1000:.1f}'
            )
            return _safe_summaries(rows, db)
        else:
            rows = catalog_discovery(
                db,
                sport=None if sport == AGGREGATE_SPORT else sport,
                region_id=region_id,
                limit=limit,
            )
            set_recommendation_cache(response, private=False)
            response.headers["Server-Timing"] = (
                f'recommendations;dur={(time.perf_counter() - started) * 1000:.1f}'
            )
            return _safe_summaries(rows, db)

    if sport == "kitesurf":
        # Personalized rider-band engine (the average-rider band when anonymous).
        rider = resolve_rider(db, effective_account, sport)
        rows = recommendations(
            db,
            rider,
            surface=surface,
            sport=sport,
            client=client,
            cache=cache,
            app_user_id=effective_account.id if effective_account else None,
            region_id=region_id,
            month=month,
            weeks=_weeks(weeks),
            location=bucket_location(lat, lon),
            limit=limit,
        )
        set_recommendation_cache(response, private=effective_account is not None)
    else:
        # Non-kite sports (and the "all" aggregate) rank through the existing
        # categorical scoring. The aggregate is always anonymous; a single sport
        # honors the signed-in rider's level when personalization is on.
        sports = AGGREGATE_SPORTS if sport == AGGREGATE_SPORT else (sport,)
        level = (
            _rider_level(db, effective_account, sport)
            if sport != AGGREGATE_SPORT
            else None
        )
        rows = scored_recommendations(
            db,
            surface=surface,
            sports=sports,
            client=client,
            cache=cache,
            level=level,
            region_id=region_id,
            month=month,
            weeks=_weeks(weeks),
            limit=limit,
        )
        set_recommendation_cache(response, private=level is not None)
    response.headers["Server-Timing"] = (
        f'recommendations;dur={(time.perf_counter() - started) * 1000:.1f}'
    )
    return _safe_summaries(rows, db)
