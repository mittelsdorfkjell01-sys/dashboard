import logging
import uuid
from datetime import datetime, timedelta, timezone
from concurrent.futures import ThreadPoolExecutor, as_completed
from time import perf_counter
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func, or_, select, true, union
from sqlalchemy.orm import Session, contains_eager, defer, load_only, noload, selectinload

from app.api._http_cache import (
    set_catalog_version_cache,
    set_landing_cache,
    set_forecast_cache,
    set_live_cache,
    set_public_cache,
    set_top_spots_cache,
    set_recommendation_cache,
)
from app.account.deps import optional_account
from app.config import get_settings
from app.db.session import get_db
from app.discovery import service as discovery
from app.live import service as live_service
from app.live.cache import Cache
from app.live.client import MAX_FORECAST_DAYS, OpenMeteoClient
from app.live.deps import get_cache, get_om_client
from app.live.public_cache import (
    get_public_forecast,
    get_public_live,
    get_public_live_many,
    get_public_live_wind_baseline,
    get_public_live_wind_baselines_many,
    get_public_measurement,
    get_public_measurements_many,
    public_live_wind_input_generations,
    public_weather_generation,
    public_weather_generations,
    set_public_forecast,
    set_public_live,
)
from app.live.weather_contract import (
    FORECAST_PRODUCT_VERSION,
    WEATHER_CONTRACT_VERSION,
    Availability,
    marine_classification,
)
from app.models import AppUser, Spot, SpotWeatherProfile, SpotWeatherSector, WindClimatologyRun
from app.names import normalize_name, slugify
from app.public_catalog import PUBLISHED, get_published_spot, published_spot_exists
from app.schemas import LandingFacets, LandingSpots, SpotRead, SpotSummary
from app.schemas.common import GeoPoint
from app.schemas.live import ForecastSeriesRead, ForecastSummaryRead, LiveConditionsRead
from app.similarity import service as similarity_service
from app.tides import service as tide_service
from app.tides.modelled_sea_level import public_modelled_sea_level
from app.tides.schemas import PublicTideRead

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/spots", tags=["spots"])

LANDING_CARD_LIMIT = 24
LANDING_PAGE_SIZE = LANDING_CARD_LIMIT


@router.get("/{spot_id}/tides", response_model=PublicTideRead, tags=["tides"])
def get_spot_tides(
    spot_id: uuid.UUID,
    days: int = Query(default=10, ge=1, le=10),
    db: Session = Depends(get_db),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> PublicTideRead:
    spot = get_published_spot(db, spot_id)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")

    stored = tide_service.public_tides(spot_id, days=days, db=db)
    if stored.get("available"):
        return PublicTideRead.model_validate(stored)

    if (
        not get_settings().tide_modelled_sea_level_fallback_enabled
        or marine_classification(spot) is not Availability.AVAILABLE
    ):
        return PublicTideRead.model_validate(stored)

    point = GeoPoint.from_geo(spot.location)
    if point is None:
        return PublicTideRead.model_validate(stored)
    try:
        marine, _diagnostics = live_service.marine_for_spot(
            spot,
            point.lat,
            point.lon,
            client=client,
            cache=cache,
        )
        modelled = public_modelled_sea_level(
            spot_id,
            marine,
            days=days,
            display_timezone=getattr(spot.weather_profile, "timezone", None),
        )
        return PublicTideRead.model_validate(modelled)
    except Exception:
        # Tide is decision-support data. Provider or parsing failures stay an
        # explicit unavailable state and must never take down the spot page.
        logger.exception("modelled sea-level fallback failed for spot %s", spot_id)
        return PublicTideRead.model_validate(stored)


def _wind_availability(
    db: Session,
    rows: list[Spot],
    timings: dict[str, float] | None = None,
) -> dict[uuid.UUID, list[float]]:
    ids = [spot.id for spot in rows]
    if not ids:
        return {}
    query_started = perf_counter()
    runs = db.execute(
        select(WindClimatologyRun.spot_id, WindClimatologyRun.public_data).where(
            WindClimatologyRun.spot_id.in_(ids),
            WindClimatologyRun.is_active.is_(True),
        )
    ).all()
    derived_started = perf_counter()
    if timings is not None:
        timings["wind-db"] = (derived_started - query_started) * 1000
    result = {}
    for spot_id, public_data in runs:
        sections = (public_data or {}).get("sections") or []
        daylight = [0.0] * 12
        suitable = [0.0] * 12
        for section in sections:
            month = section.get("month")
            if not isinstance(month, int) or not 1 <= month <= 12:
                continue
            index = month - 1
            daylight[index] += section.get("daylight_hours", 0) or 0
            suitable[index] += (
                section.get("windows", {}).get("15_20", {}).get("hours", 0) or 0
            )
        months = [
            round(suitable[i] / daylight[i] * 100, 1) if daylight[i] else 0.0
            for i in range(12)
        ]
        if len(sections) == 48:
            result[spot_id] = months
    if timings is not None:
        timings["wind-derive"] = (perf_counter() - derived_started) * 1000
    return result


def _safe_summaries(
    rows: list[Spot],
    db: Session,
    timings: dict[str, float] | None = None,
    *,
    include_wind_availability: bool = True,
) -> list[SpotSummary]:
    """Serialize a list of spots, skipping (and logging) any row whose data
    can't be summarized. One malformed spot must never 500 the whole list — a
    single bad record would otherwise take down the public landing/map views.
    The log names the spot so the underlying data can be repaired."""
    out: list[SpotSummary] = []
    wind = _wind_availability(db, rows, timings) if include_wind_availability else {}
    summary_started = perf_counter()
    for s in rows:
        try:
            out.append(SpotSummary.from_orm_spot(s, wind.get(s.id)))
        except Exception:
            logger.exception(
                "skipping spot %s (%s): summary serialization failed",
                getattr(s, "id", None),
                getattr(s, "slug", None),
            )
    if timings is not None:
        timings["summary-build"] = (perf_counter() - summary_started) * 1000
    return out


def _summary_options(*, load_region: bool = True):
    """Columns/relationships shared by small public collection responses."""
    options = (
        defer(Spot.overrides),
        defer(Spot.era5_cell),
        load_only(
            Spot.id,
            Spot.slug,
            Spot.name,
            Spot.region_id,
            Spot.location,
            Spot.sports,
            Spot.water_type,
            Spot.bottom_type,
            Spot.level,
            Spot.water_character,
            Spot.style,
            Spot.facilities,
            Spot.status,
            Spot.facing,
            Spot.origin,
            Spot.contributor_name,
            Spot.editorial_classification,
            Spot.editorial,
            Spot.variant_conditions,
            Spot.image,
        ),
        noload(Spot.weather_profile),
    )
    if load_region:
        return (*options, selectinload(Spot.region))
    return options


LandingClassification = Literal["world_class", "worth_trip"]
LandingStyle = Literal["freeride", "freestyle", "big_air", "wave_riding"]

# The landing filter panel's groups and their options, in panel order. The
# facet counts below are computed for exactly these (decided 2026-12-24:
# Einordnung + Stil joined Sportart and Level). Sports and levels mirror
# app.admin.constants SPORTS / LEVELS; they are spelled out here because
# importing app.admin pulls the whole admin package into the public cold start
# (tests/test_landing_facets.py keeps the copies in step).
LANDING_FACET_OPTIONS: dict[str, tuple[str, ...]] = {
    "sport": ("kitesurf", "windsurf", "wing", "surf"),
    "level": ("beginner", "advanced", "expert", "competition"),
    "classification": ("world_class", "worth_trip"),
    "style": ("freeride", "freestyle", "big_air", "wave_riding"),
}


def _landing_condition(group: str, value: str):
    """SQL condition: a spot matches one landing filter option."""
    if group == "sport":
        return Spot.sports.any(value)
    if group == "level":
        return Spot.level.any(value)
    if group == "classification":
        return Spot.editorial_classification == value
    if group == "style":
        return Spot.style.any(value)
    raise ValueError(group)


def _landing_filters(selection: dict[str, str | None], *, skip: str | None = None) -> list:
    """Published + every chosen landing option, except the group `skip`."""
    filters = [Spot.status == PUBLISHED]
    for group, value in selection.items():
        if value is not None and group != skip:
            filters.append(_landing_condition(group, value))
    return filters


@router.get("/landing/facets", response_model=LandingFacets)
def landing_facets(
    db: Session = Depends(get_db),
    sport: str | None = Query(default=None),
    level: str | None = Query(default=None),
    classification: LandingClassification | None = Query(default=None),
    style: LandingStyle | None = Query(default=None),
) -> Response:
    """Spot counts for every landing filter option under the current selection.

    Each option counts the spots it would yield together with the choices in
    the OTHER groups (a group's own choice is left out, so its options stay
    comparable). One aggregate query over the published catalogue: the count
    columns are `FILTER` clauses, so the table is read once however many
    options there are.
    """
    selection = {"sport": sport, "level": level, "classification": classification, "style": style}
    columns = [func.count(Spot.id).filter(*_landing_filters(selection)[1:] or [true()]).label("total")]
    keys: list[tuple[str, str]] = []
    for group, options in LANDING_FACET_OPTIONS.items():
        others = _landing_filters(selection, skip=group)[1:]
        columns.append(func.count(Spot.id).filter(*others or [true()]).label(f"{group}__all"))
        keys.append((group, "all"))
        for option in options:
            columns.append(
                func.count(Spot.id)
                .filter(*others, _landing_condition(group, option))
                .label(f"{group}__{option}")
            )
            keys.append((group, option))
    row = db.execute(select(*columns).where(Spot.status == PUBLISHED)).one()
    groups: dict[str, dict[str, int]] = {group: {} for group in LANDING_FACET_OPTIONS}
    for index, (group, option) in enumerate(keys, start=1):
        groups[group][option] = int(row[index] or 0)
    payload = LandingFacets(total=int(row[0] or 0), groups=groups)
    response = Response(content=payload.model_dump_json(), media_type="application/json")
    set_landing_cache(response)
    return response


@router.get("/landing", response_model=LandingSpots)
def landing_spots(
    db: Session = Depends(get_db),
    page: int = Query(default=1, ge=1, le=10_000),
    sport: str | None = Query(default=None),
    level: str | None = Query(default=None),
    classification: LandingClassification | None = Query(default=None),
    style: LandingStyle | None = Query(default=None),
    sort: Literal["recommended", "az"] = Query(default="recommended"),
) -> Response:
    """Return one landing catalogue page without loading the full catalogue.

    The unfiltered first page keeps the existing alphabetical window and adds
    curated hero spots beyond it. Later pages continue alphabetically while
    excluding every spot already shown on that first page.
    """
    started = perf_counter()
    initial_ids = (
        select(Spot.id.label("id"))
        .where(Spot.status == PUBLISHED)
        .order_by(Spot.name)
        .limit(LANDING_CARD_LIMIT)
        .cte("landing_initial_ids")
    )
    hero_ids = (
        select(Spot.id.label("id"))
        .where(
            Spot.status == PUBLISHED,
            Spot.image["hero_reel"].as_boolean().is_(True),
            ~Spot.id.in_(select(initial_ids.c.id)),
        )
        .order_by(Spot.name)
        .cte("landing_hero_ids")
    )
    selected_ids = union(
        select(initial_ids.c.id), select(hero_ids.c.id)
    ).cte("landing_spot_ids")
    selection = {"sport": sport, "level": level, "classification": classification, "style": style}
    published_filters = _landing_filters(selection)
    filtered = any(value is not None for value in selection.values())

    catalogue_stats = (
        select(
            func.count(Spot.id).label("total"),
            func.max(Spot.updated_at).label("latest"),
            func.count(Spot.id)
            .filter(Spot.origin == "community")
            .label("community_count"),
        )
        .where(Spot.status == PUBLISHED)
        .cte("landing_catalogue_stats")
    )
    filtered_stats = (
        select(func.count(Spot.id).label("total"))
        .where(*published_filters)
        .cte("landing_filtered_stats")
    )
    if filtered or sort == "az":
        page_ids = (
            select(Spot.id.label("id"))
            .where(*published_filters)
            .order_by(Spot.name, Spot.id)
            .offset((page - 1) * LANDING_PAGE_SIZE)
            .limit(LANDING_PAGE_SIZE)
            .cte("landing_page_ids")
        )
    elif page == 1:
        page_ids = selected_ids
    else:
        page_ids = (
            select(Spot.id.label("id"))
            .where(
                Spot.status == PUBLISHED,
                ~Spot.id.in_(select(selected_ids.c.id)),
            )
            .order_by(Spot.name, Spot.id)
            .offset((page - 2) * LANDING_PAGE_SIZE)
            .limit(LANDING_PAGE_SIZE)
            .cte("landing_page_ids")
        )
    db.connection()
    connected = perf_counter()
    records = db.execute(
        select(
            Spot,
            filtered_stats.c.total,
            catalogue_stats.c.total,
            catalogue_stats.c.latest,
            catalogue_stats.c.community_count,
        )
        .select_from(catalogue_stats)
        .join(filtered_stats, true())
        .outerjoin(page_ids, true())
        .outerjoin(Spot, Spot.id == page_ids.c.id)
        .outerjoin(Spot.region)
        .options(
            *_summary_options(load_region=False),
            contains_eager(Spot.region),
        )
        .order_by(Spot.name)
    ).all()
    rows = [
        spot
        for spot, _total, _catalogue_total, _latest, _community_count in records
        if spot is not None
    ]
    count = records[0][1] if records else 0
    catalogue_count = records[0][2] if records else 0
    latest = records[0][3] if records else None
    community_count = records[0][4] if records else 0
    queried = perf_counter()
    timings: dict[str, float] = {}
    # Landing cards and the hero do not render monthly climatology availability.
    # Avoid reading and reducing the large active-run JSON blobs on this path.
    summaries = _safe_summaries(
        rows, db, timings, include_wind_availability=False
    )
    summaries_built = perf_counter()
    latest_token = latest.isoformat() if latest is not None else "none"
    payload = LandingSpots(
        spots=summaries,
        total=count,
        version=f"{catalogue_count}:{latest_token}",
        page_size=LANDING_PAGE_SIZE,
        origins_mixed=bool(community_count) and community_count < catalogue_count,
    )
    validated = perf_counter()
    body = payload.model_dump_json()
    serialized = perf_counter()
    timings["catalogue-connect"] = (connected - started) * 1000
    timings["catalogue-query"] = (queried - connected) * 1000
    timings["landing-model"] = (validated - summaries_built) * 1000
    timings["landing-json"] = (serialized - validated) * 1000
    timings["landing-handler"] = (serialized - started) * 1000
    response = Response(content=body, media_type="application/json")
    # Short shared cache (5 min, see _http_cache): the single query above keeps
    # a cold request fast, the edge keeps most requests off the database
    # (decided 2026-12-08 over a no-store variant).
    set_landing_cache(response)
    response.headers["Server-Timing"] = ", ".join(
        f"{name};dur={duration:.1f}" for name, duration in timings.items()
    )
    return response


@router.get("", response_model=list[SpotSummary])
def list_spots(
    response: Response,
    db: Session = Depends(get_db),
    region_id: uuid.UUID | None = Query(default=None),
    sport: str | None = Query(
        default=None, description="Filter to spots offering this sport"
    ),
    level: str | None = Query(
        default=None, description="Filter to spots at this rider level"
    ),
    water_character: str | None = Query(
        default=None, description="Filter by water character (Wasserart)"
    ),
    style: list[str] | None = Query(
        default=None, description="Filter to spots offering any of these riding styles"
    ),
    bottom_type: list[str] | None = Query(
        default=None, description="Filter to spots matching any selected bottom type"
    ),
    ids: str | None = Query(
        default=None, max_length=4000,
        description="Only these spots: comma-separated UUIDs (max 100), unknown ones are skipped",
    ),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    catalog_version: str | None = Query(
        default=None,
        deprecated=True,
        description="Legacy cache-busting parameter; lists always read the current catalogue",
    ),
    account: AppUser | None = Depends(optional_account),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> list[SpotSummary]:
    """List spots (lightweight view — no legacy climatology/overrides blobs; editorial
    is loaded only to derive the tile's typical wind/wave-height figure, never
    returned raw).

    V2 wind availability is supplied from the active versioned run.
    """
    # Don't load the heavy JSONB columns for a list view — editorial stays
    # (SpotSummary derives typical_wind_kt/typical_wave_height_m from it).
    personalized_region_requested = sport == "kitesurf" and region_id is not None
    personalized_region = False
    if personalized_region_requested:
        from app.weather.decision_gates import capability_status

        gate = capability_status(
            db, "forecast_sorting", sport="kitesurf",
            region_id=region_id, horizon_bucket="0_48h",
        )
        personalized_region = bool(gate["ready"])
        response.headers["X-Surfwinddata-Decision-Mode"] = (
            "forecast-gated" if personalized_region else "catalog-manual"
        )
        if personalized_region:
            response.headers["X-Surfwinddata-Gate-Evidence"] = ",".join(gate["evidence_ids"])
    relationship_option = (
        selectinload(Spot.weather_profile).selectinload(SpotWeatherProfile.sectors)
        if personalized_region
        else noload(Spot.weather_profile)
    )
    stmt = (
        select(Spot)
        .where(Spot.status == PUBLISHED)
        .options(
                defer(Spot.overrides),
            defer(Spot.era5_cell),
            load_only(
                Spot.id,
                Spot.slug,
                Spot.name,
                Spot.region_id,
                Spot.location,
                Spot.sports,
                Spot.water_type,
                Spot.bottom_type,
                Spot.level,
                Spot.water_character,
                Spot.style,
                Spot.facilities,
                Spot.status,
                Spot.facing,
                Spot.origin,
                Spot.contributor_name,
                Spot.editorial_classification,
                Spot.editorial,
                Spot.variant_conditions,
                Spot.image,
            ),
            selectinload(Spot.region),
            relationship_option,
        )
    )
    if ids is not None:
        wanted: set[uuid.UUID] = set()
        for token in ids.split(","):
            try:
                wanted.add(uuid.UUID(token.strip()))
            except ValueError:
                continue
        if len(wanted) > 100:
            raise HTTPException(status_code=400, detail="Too many ids (max 100)")
        stmt = stmt.where(Spot.id.in_(wanted))
    if region_id is not None:
        stmt = stmt.where(Spot.region_id == region_id)
    if sport is not None:
        stmt = stmt.where(Spot.sports.any(sport))
    if level is not None:
        stmt = stmt.where(Spot.level.any(level))
    if water_character is not None:
        stmt = stmt.where(Spot.water_character.any(water_character))
    if style:
        # Match spots offering ANY of the requested styles (array overlap).
        stmt = stmt.where(Spot.style.overlap(style))
    if bottom_type:
        stmt = stmt.where(Spot.bottom_type.overlap(bottom_type))
    if personalized_region:
        from app.recommendations.service import rank_existing_spots
        from app.scoring.rider.resolve import resolve_rider

        rows = rank_existing_spots(
            db,
            list(db.scalars(stmt)),
            resolve_rider(db, account, "kitesurf"),
            client=client,
            cache=cache,
            app_user_id=account.id if account else None,
        )[offset : offset + limit]
        set_recommendation_cache(response, private=account is not None)
    else:
        rows = db.scalars(stmt.order_by(Spot.name).limit(limit).offset(offset)).all()
    if not personalized_region:
        set_public_cache(response)
    return _safe_summaries(rows, db)


@router.get("/version")
def spot_catalog_version(
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, str | bool]:
    """Return a cheap change token for automatic public-map refreshes.

    Carries ``origins_mixed`` alongside it: whether the published catalogue
    holds both editorial and community spots. While it is all ours, the origin
    mark would sit on every spot and inform about nothing, so the public
    surfaces keep it hidden until the first community spot is live.
    """
    count, latest, community = db.execute(
        select(
            func.count(Spot.id),
            func.max(Spot.updated_at),
            func.count(Spot.id).filter(Spot.origin == "community"),
        ).where(Spot.status == PUBLISHED)
    ).one()
    set_catalog_version_cache(response)
    latest_token = latest.isoformat() if latest is not None else "none"
    return {
        "version": f"{count}:{latest_token}",
        "origins_mixed": bool(community) and community < count,
    }


@router.get("/top", response_model=list[SpotSummary])
def list_top_spots(
    response: Response,
    db: Session = Depends(get_db),
    limit: int = Query(default=5, ge=1, le=20),
    sport: str | None = Query(
        default=None, description="Rank only spots offering this sport"
    ),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
    account: AppUser | None = Depends(optional_account),
) -> list[SpotSummary]:
    """ "aktuelle Top Spots": published spots ranked by a blend of this week's
    wind forecast, today's conditions and community popularity.

    Stable within a day and re-ranked when the date rolls over (a date seed also
    rotates ties), so the set changes daily. Declared before ``/{spot_id}`` so
    ``/spots/top`` is matched as a literal path, not a spot id.

    Kitesurf uses the personalized `now` surface and returns an empty list when
    no spot is feasible. Other sports retain the legacy featured fallback.
    """
    from app.recommendations.service import catalog_discovery
    from app.weather.decision_gates import capability_status

    gate = capability_status(
        db, "forecast_sorting", sport=sport or "all",
        region_id=None, horizon_bucket="0_48h",
    )
    response.headers["X-Surfwinddata-Decision-Mode"] = (
        "forecast-gated" if gate["ready"] else "catalog-manual"
    )
    if not gate["ready"]:
        ordered = catalog_discovery(db, sport=sport, region_id=None, limit=limit)
        set_top_spots_cache(response)
        return _safe_summaries(ordered, db)[:limit]

    response.headers["X-Surfwinddata-Gate-Evidence"] = ",".join(gate["evidence_ids"])
    if sport == "kitesurf":
        from app.recommendations.service import RecommendationSurface, recommendations
        from app.scoring.rider.resolve import resolve_rider

        ordered = recommendations(
            db,
            resolve_rider(db, account, sport),
            surface=RecommendationSurface.NOW,
            sport=sport,
            client=client,
            cache=cache,
            app_user_id=account.id if account else None,
            limit=limit,
        )
        set_recommendation_cache(response, private=account is not None)
        return _safe_summaries(ordered, db)[:limit]

    # Over-fetch a few extra candidates so a single spot dropped by
    # _safe_summaries (malformed data) doesn't shrink the row below `limit`.
    fetch_n = min(limit + 3, 20)
    try:
        ids = discovery.top_spot_ids(
            db,
            limit=fetch_n,
            sport=sport,
            client=client,
            cache=cache,
            compute_on_miss=False,
        )
    except Exception:
        logger.exception("featured top-spots ranking failed — serving published list")
        db.rollback()
        ids = []

    if ids:
        by_id = {
            s.id: s
            for s in db.scalars(
                select(Spot)
                .where(Spot.id.in_(ids), Spot.status == PUBLISHED)
                .options(selectinload(Spot.region))
            )
        }
        ordered = [by_id[i] for i in ids if i in by_id]
    else:
        # Graceful fallback: the pre-ranking behaviour (published spots by name).
        stmt = (
            select(Spot)
            .where(Spot.status == "published")
            .options(selectinload(Spot.region))
        )
        if sport is not None:
            stmt = stmt.where(Spot.sports.any(sport))
        ordered = list(db.scalars(stmt.order_by(Spot.name).limit(fetch_n)))

    set_top_spots_cache(response)
    # Serialize (dropping any malformed rows), then trim to the requested count.
    return _safe_summaries(ordered, db)[:limit]


@router.get("/live", response_model=list[LiveConditionsRead], tags=["live"])
def get_spots_live_batch(
    response: Response,
    ids: str = Query(..., description="Comma-separated spot UUIDs (max 20)"),
    db: Session = Depends(get_db),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> list[LiveConditionsRead]:
    """Current conditions for several spots in one call — replaces the per-tile
    fan-out on the landing/map views (one round-trip instead of N).

    Declared before ``/{spot_id}`` so the literal ``/spots/live`` wins over the
    UUID path. Unknown or malformed ids are skipped rather than failing the whole
    batch; duplicates are de-duplicated; the count is capped to keep per-request
    work bounded. Each item carries its ``spot_id`` so the client can map results.
    """
    set_live_cache(response)
    tokens = [t.strip() for t in ids.split(",") if t.strip()]
    if not tokens:
        return []
    if len(tokens) > 20:
        raise HTTPException(status_code=400, detail="Too many ids (max 20)")

    parsed: list[uuid.UUID] = []
    seen: set[str] = set()
    for token in tokens:
        if token in seen:
            continue
        seen.add(token)
        try:
            spot_id = uuid.UUID(token)
        except ValueError:
            continue
        parsed.append(spot_id)

    results: dict[uuid.UUID, LiveConditionsRead] = {}
    missing: list[uuid.UUID] = []
    generations = public_weather_generations(cache, parsed)
    cached_live = get_public_live_many(cache, generations)
    for spot_id in parsed:
        cached = cached_live.get(spot_id)
        if cached is None:
            missing.append(spot_id)
            continue
        try:
            results[spot_id] = LiveConditionsRead.model_validate(cached)
        except Exception:
            logger.warning("discarding invalid public live cache for spot %s", spot_id)
            missing.append(spot_id)

    rows = list(
        db.scalars(
            select(Spot)
            .where(Spot.id.in_(missing), Spot.status == PUBLISHED)
            .options(
                load_only(Spot.id, Spot.location, Spot.model_pref, Spot.water_type),
                selectinload(Spot.weather_profile).options(
                    load_only(
                        SpotWeatherProfile.active,
                        SpotWeatherProfile.timezone,
                        SpotWeatherProfile.elevation_m,
                        SpotWeatherProfile.coastal_normal_deg,
                        SpotWeatherProfile.quality_tier,
                        SpotWeatherProfile.physics_version,
                        SpotWeatherProfile.reviewed_at,
                    ),
                    selectinload(SpotWeatherProfile.sectors).load_only(
                        SpotWeatherSector.start_deg,
                        SpotWeatherSector.end_deg,
                        SpotWeatherSector.speed_factor,
                        SpotWeatherSector.direction_offset_deg,
                        SpotWeatherSector.version,
                        SpotWeatherSector.enabled,
                        SpotWeatherSector.note,
                    ),
                ),
            )
        )
    ) if missing else []
    by_id = {spot.id: spot for spot in rows}
    ordered = [by_id[spot_id] for spot_id in parsed if spot_id in by_id]
    with ThreadPoolExecutor(max_workers=min(4, len(ordered) or 1)) as pool:
        futures = {
            pool.submit(
                live_service.get_live_conditions_for_spot,
                spot,
                client=client,
                cache=cache,
            ): spot.id
            for spot in ordered
        }
        for future in as_completed(futures):
            try:
                data = dict(future.result())
                data["model"] = "surfwinddata"
                data["models"] = []
                spot_id = futures[future]
                result = LiveConditionsRead.model_validate(data)
                results[spot_id] = result
                set_public_live(
                    cache,
                    spot_id,
                    result.model_dump(mode="json"),
                    generation=generations[spot_id],
                )
            except Exception:
                logger.exception("live batch failed for spot %s", futures[future])
    # Attach the separate station measurement at serve time (main thread, one
    # session) so a batch item carries the same measurement a single fetch would,
    # without ever pinning it into the shared model-nowcast cache. Freshly
    # computed spots already did DB work, so we compute (and warm) their
    # measurement from the database; cache-hit spots stay DB-free.
    result_ids = list(results)
    cached_measurements = get_public_measurements_many(cache, result_ids)
    cached_baselines = get_public_live_wind_baselines_many(
        cache, {spot_id: generations[spot_id] for spot_id in result_ids}
    )
    input_generations = public_live_wind_input_generations(cache, result_ids)
    measurement_misses = [
        spot_id for spot_id in result_ids if cached_measurements.get(spot_id) is None
    ]
    if measurement_misses and isinstance(db, Session):
        cached_measurements.update(
            live_service.public_station_measurements(
                db,
                measurement_misses,
                cache=cache,
                wind_directions={
                    spot_id: results[spot_id].current.dir
                    for spot_id in measurement_misses
                },
            )
        )
    for spot_id in result_ids:
        measurement = cached_measurements.get(spot_id)
        enriched = results[spot_id].model_dump(mode="json")
        enriched["measurement"] = measurement
        enriched["live_wind"] = live_service.public_live_wind_analysis(
            db,
            spot_id,
            cached_baselines.get(spot_id),
            cache=cache,
            weather_generation=generations[spot_id],
            input_generation=input_generations[spot_id],
        )
        results[spot_id] = LiveConditionsRead.model_validate(enriched)
    return [results[spot_id] for spot_id in parsed if spot_id in results]


def _published_spot_by_reference(db: Session, reference: str) -> Spot | None:
    """Resolve UUID, legacy slug, or a display-name URL without exposing IDs."""
    try:
        spot_id = uuid.UUID(reference)
    except ValueError:
        spot_id = None
    if spot_id is not None:
        return db.scalar(
            select(Spot)
            .where(Spot.id == spot_id, Spot.status == PUBLISHED)
            .options(selectinload(Spot.region))
        )

    exact_slug = db.scalar(
        select(Spot)
        .where(Spot.slug == reference.casefold(), Spot.status == PUBLISHED)
        .options(selectinload(Spot.region))
    )
    if exact_slug is not None:
        return exact_slug

    try:
        normalized = normalize_name(reference.replace("-", " "))
        route_slug = slugify(reference)
    except ValueError:
        return None
    rows = list(
        db.scalars(
            select(Spot)
            .where(
                Spot.status == PUBLISHED,
                or_(
                    Spot.slug == reference.casefold(),
                    Spot.slug == route_slug,
                    Spot.slug.endswith(f"-{route_slug}"),
                    Spot.normalized_name == normalized,
                ),
            )
            .options(selectinload(Spot.region))
            .order_by(Spot.name)
            .limit(2)
        )
    )
    slug_match = next(
        (
            spot
            for spot in rows
            if spot.slug in {reference.casefold(), route_slug}
        ),
        None,
    )
    if slug_match is not None:
        return slug_match
    if len(rows) > 1:
        raise HTTPException(status_code=409, detail="Spot name is ambiguous")
    return rows[0] if rows else None


@router.get(
    "/{spot_reference}",
    response_model=SpotRead,
    response_model_exclude={"overrides", "finish_rank"},
)
def get_spot(
    spot_reference: str, db: Session = Depends(get_db)
) -> Response:
    started = perf_counter()
    spot = _published_spot_by_reference(db, spot_reference)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    queried = perf_counter()
    payload = SpotRead.from_orm_spot(spot, public=True)
    modeled = perf_counter()
    body = payload.model_dump_json(exclude={"overrides", "finish_rank"})
    serialized = perf_counter()
    response = Response(content=body, media_type="application/json")
    set_public_cache(response)
    response.headers["Server-Timing"] = ", ".join(
        (
            f"spot-query;dur={(queried - started) * 1000:.1f}",
            f"spot-model;dur={(modeled - queried) * 1000:.1f}",
            f"spot-json;dur={(serialized - modeled) * 1000:.1f}",
            f"spot-handler;dur={(serialized - started) * 1000:.1f}",
        )
    )
    return response


@router.get("/{spot_reference}/wind-climatology")
def get_wind_climatology(
    spot_reference: str,
    response: Response,
    db: Session = Depends(get_db),
    from_year: int | None = Query(None, ge=1940, le=2100),
    to_year: int | None = Query(None, ge=1940, le=2100),
) -> dict:
    """Public V2 wind availability; never exposes cell warnings or run errors.

    ``from_year``/``to_year`` serve a user-chosen year sub-window, re-aggregated
    from the active run's stored per-year bins (no provider fetch)."""
    spot = _published_spot_by_reference(db, spot_reference)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    from app.wind_climatology.service import public_state, windowed_public

    if from_year is not None and to_year is not None:
        payload = windowed_public(db, spot.id, from_year, to_year) or public_state(db, spot.id)
    else:
        payload = public_state(db, spot.id)
    if payload.get("status") == "ready":
        set_public_cache(response)
        period = payload.get("period") or {}
        response.headers["ETag"] = f'"wind-climatology-v2:{spot.id}:{period.get("start_year")}-{period.get("end_year")}:{payload.get("algorithm_version", "")}"'
    else:
        # A missing/pending dataset is transient. Caching that placeholder at
        # the edge would hide a newly completed worker run for up to a day.
        response.headers["Cache-Control"] = "no-store"
    return payload


@router.get("/{spot_reference}/wind-climatology-v3")
def get_wind_climatology_v3(
    spot_reference: str,
    response: Response,
    db: Session = Depends(get_db),
    min_wind_kn: int = Query(15, ge=5, le=40),
    max_wind_kn: int | None = Query(20, ge=6, le=40),
    open_upper: bool = Query(False),
    direction_mode: Literal["all", "usable"] = Query("all"),
    from_year: int | None = Query(None, ge=1940, le=2100),
    to_year: int | None = Query(None, ge=1940, le=2100),
) -> dict:
    """Public, read-only V3 weekly reliability contract.

    Serves exactly one prepared variant of the active, ready V3 run, gated by
    the wind-climatology-v3 public rollout flag/allowlist. ``from_year``/``to_year``
    re-collapse the stored per-year grid for a chosen window. Never triggers a
    calculation, never queries a provider, never exposes run errors/warnings.
    """
    spot = _published_spot_by_reference(db, spot_reference)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")

    from app.wind_climatology import v3_service

    try:
        payload, cache_key = v3_service.public_variant(
            db,
            spot.id,
            min_wind_kn=min_wind_kn,
            max_wind_kn=None if open_upper else max_wind_kn,
            direction_mode=direction_mode,
            from_year=from_year,
            to_year=to_year,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Wind climatology V3 not available for this spot")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    set_public_cache(response)
    response.headers["ETag"] = f'"{cache_key}"'
    return payload


@router.get("/{spot_id}/live", response_model=LiveConditionsRead, tags=["live"])
def get_spot_live(
    spot_id: uuid.UUID,
    response: Response,
    db: Session = Depends(get_db),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> LiveConditionsRead:
    """Current conditions for a spot (Open-Meteo, cached). Not persisted."""
    set_live_cache(response)
    generation = public_weather_generation(cache, spot_id)
    cached = get_public_live(cache, spot_id, generation=generation)
    if cached is not None:
        # The cached product is the model nowcast only; attach the separate
        # station measurement from its own cache layer (no DB on a cache hit) so
        # single and batch stay consistent without pinning it into the nowcast.
        enriched = dict(cached)
        measurement = get_public_measurement(cache, spot_id)
        if measurement is None and isinstance(db, Session):
            measurement = live_service.public_station_measurement(
                db,
                spot_id,
                cache=cache,
                wind_direction_deg=(cached.get("current") or {}).get("dir"),
            )
        enriched["measurement"] = measurement
        baseline = get_public_live_wind_baseline(
            cache,
            spot_id,
            generation=generation,
        )
        if baseline is not None:
            enriched["live_wind"] = live_service.public_live_wind_analysis(
                db,
                spot_id,
                baseline,
                cache=cache,
            )
        return LiveConditionsRead.model_validate(enriched)
    if not published_spot_exists(db, spot_id):
        raise HTTPException(status_code=404, detail="Spot not found")
    try:
        data = live_service.get_live_conditions(
            spot_id, db=db, client=client, cache=cache
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Spot not found")
    data = dict(data)
    data["model"] = "surfwinddata"
    data["models"] = []
    result = LiveConditionsRead.model_validate(data)
    set_public_live(
        cache,
        spot_id,
        result.model_dump(mode="json"),
        generation=generation,
    )
    return result


@router.get("/{spot_id}/forecast", response_model=ForecastSeriesRead, tags=["live"])
def get_spot_forecast(
    spot_id: uuid.UUID,
    response: Response,
    db: Session = Depends(get_db),
    days: int = Query(default=MAX_FORECAST_DAYS, ge=1, le=MAX_FORECAST_DAYS),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> ForecastSeriesRead:
    """Surfwinddata 10-day forecast with real hourly detail for every day."""
    def serve(payload: dict) -> ForecastSeriesRead:
        result = ForecastSeriesRead.model_validate({
            **payload, "days": list(payload.get("days") or [])[:days],
        })
        now = datetime.now(timezone.utc)
        if result.valid_until is not None and result.valid_until <= now:
            result.stale = True
        if result.stale:
            result.availability = {
                key: "available_stale" if value == "available" else value
                for key, value in result.availability.items()
            }
        set_forecast_cache(
            response, valid_until=result.valid_until, stale=result.stale, now=now,
        )
        return result

    generation = public_weather_generation(cache, spot_id)
    cached = get_public_forecast(cache, spot_id, generation=generation)
    if cached is not None:
        return serve(cached)
    if not published_spot_exists(db, spot_id):
        raise HTTPException(status_code=404, detail="Spot not found")
    from app.forecast.publisher import active_snapshot, public_payload

    snapshot = active_snapshot(db, spot_id)
    if snapshot is not None:
        snapshot_data = public_payload(snapshot)
        snapshot_days = snapshot_data.get("days") or []
        # Only publish snapshots produced for the current ten-day hourly
        # product. Older five-day-detail snapshots fall through to a rebuild.
        if (
            snapshot_data.get("contract_version") == WEATHER_CONTRACT_VERSION
            and snapshot_data.get("product_version") == FORECAST_PRODUCT_VERSION
            and len(snapshot_days) == MAX_FORECAST_DAYS
            and all(
                day.get("detail") == "hourly" and bool(day.get("hours"))
                for day in snapshot_days
            )
        ):
            full_result = ForecastSeriesRead.model_validate(snapshot_data)
            stored = full_result.model_dump(mode="json")
            set_public_forecast(
                cache,
                spot_id,
                stored,
                valid_until=snapshot.valid_until,
                generation=generation,
            )
            return serve(stored)
    try:
        data = live_service.get_forecast_series(
            spot_id, MAX_FORECAST_DAYS, db=db, client=client, cache=cache
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Spot not found")
    # Transitional cold path: a spot always retains the working global
    # baseline even before its first persisted publisher job completes.
    data["model"] = "surfwinddata"
    data["models"] = []
    data["product"] = "Surfwinddata Forecast"
    data["attributions"] = [
        {
            "provider": "Open-Meteo",
            "text": "Weather data by Open-Meteo.com",
            "url": "https://open-meteo.com/",
            "licence": "CC BY 4.0",
        }
    ]
    result = ForecastSeriesRead.model_validate(data)
    stored = result.model_dump(mode="json")
    valid_until = datetime.now(timezone.utc) + timedelta(hours=3)
    stored["valid_until"] = valid_until.isoformat()
    set_public_forecast(
        cache,
        spot_id,
        stored,
        valid_until=valid_until,
        generation=generation,
    )
    return serve(stored)


def _current_forecast_hour(
    forecast: ForecastSeriesRead,
    *,
    now: datetime | None = None,
):
    """Return the valid forecast hour nearest to now, preferring the future on ties."""
    if forecast.stale:
        return None
    reference = now or datetime.now(timezone.utc)
    candidates = []
    for day in forecast.days:
        for hour in day.hours:
            provenance = hour.provenance
            try:
                valid_at = datetime.fromisoformat(hour.time.replace("Z", "+00:00"))
            except (TypeError, ValueError):
                continue
            if valid_at.tzinfo is None:
                continue
            if (
                hour.stale
                or provenance is None
                or provenance.source_type != "forecast"
                or provenance.observation_type != "forecast"
                or provenance.stale
                or provenance.availability != "available"
                or provenance.valid_at is None
            ):
                continue
            delta = (valid_at.astimezone(timezone.utc) - reference).total_seconds()
            resolution_seconds = (provenance.temporal_resolution_minutes or 60) * 60
            if abs(delta) > resolution_seconds:
                continue
            candidates.append((abs(delta), 0 if delta >= 0 else 1, valid_at, hour))
    return min(candidates, key=lambda item: item[:3])[3] if candidates else None


@router.get("/{spot_id}/forecast-summary", response_model=ForecastSummaryRead, tags=["live"])
def get_spot_forecast_summary(
    spot_id: uuid.UUID,
    response: Response,
    db: Session = Depends(get_db),
    client: OpenMeteoClient = Depends(get_om_client),
    cache: Cache = Depends(get_cache),
) -> ForecastSummaryRead:
    """Current forecast hour for lightweight, forecast-only spot hints."""
    forecast = get_spot_forecast(
        spot_id,
        response=response,
        db=db,
        # Two calendar days preserve the genuinely nearest hour around midnight
        # while the response still exposes only one compact hour.
        days=2,
        client=client,
        cache=cache,
    )
    return ForecastSummaryRead(
        spot_id=forecast.spot_id,
        model=forecast.model,
        generated_at=forecast.generated_at,
        valid_until=forecast.valid_until,
        timezone=forecast.timezone,
        hour=_current_forecast_hour(forecast),
    )


@router.get("/{spot_id}/similar", tags=["similarity"])
def get_spot_similar(
    spot_id: uuid.UUID,
    mode: str = Query(default="charakter", description="charakter | saison | beides"),
    sport: str | None = Query(default=None),
    level: str | None = Query(default=None),
    limit: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db),
) -> dict:
    """Spots similar in character (feel), season (when they run), or both."""
    if get_published_spot(db, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    profile = {"level": level} if level else None
    try:
        return similarity_service.find_similar_spots(
            spot_id, mode, sport, profile, db=db, limit=limit
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Spot not found")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/{spot_id}/alternatives", tags=["similarity"])
def get_spot_alternatives(
    spot_id: uuid.UUID,
    sport: str | None = Query(default=None),
    week: int | None = Query(default=None, ge=1, le=52),
    level: str | None = Query(default=None),
    limit: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db),
) -> dict:
    """Character-similar spots that are running in the chosen week, ranked."""
    if get_published_spot(db, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    profile = {"level": level} if level else None
    time_context = {"week": week} if week else None
    try:
        return similarity_service.find_alternatives(
            spot_id, time_context, sport, profile, db=db, limit=limit
        )
    except LookupError:
        raise HTTPException(status_code=404, detail="Spot not found")
