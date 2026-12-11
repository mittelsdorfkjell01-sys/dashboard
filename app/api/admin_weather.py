"""Authenticated weather-profile management and volatile diagnostics."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, selectinload

from app.auth.deps import Principal, get_actor, require_role
from app.admin.audit import record_audit
from app.db.session import get_db
from app.live import service as live_service
from app.live.cache import Cache
from app.live.deps import get_cache
from app.weather.profiles import WIND_CLIMATOLOGY_V3_NOTE, is_forecast_sector
from app.weather.usable_directions import (
    apply_geometry_to_profile,
    usable_direction_state,
)
from app.weather.decision_gates import CAPABILITIES, capability_status
from app.models import (
    ForecastProcessingJob,
    ForecastSectorGateEvidence,
    ForecastSnapshot,
    Region,
    ForecastVerificationScore,
    Spot,
    SpotGeoProfileVersion,
    SpotGeoShadowProfile,
    SpotGeoShadowSector,
    SpotWeatherProfile,
    SpotWeatherSector,
    WeatherModelCalibration,
    WeatherObservation,
    WeatherStation,
    WeatherShadowForecast,
    WeatherShadowRun,
    WeatherShadowStudy,
    WindClimatologyCell,
    WindClimatologyRun,
)

router = APIRouter(
    prefix="/admin/weather",
    tags=["admin-weather"],
    dependencies=[Depends(require_role("admin", "curator"))],
)


@router.get("/decision-support/status")
def decision_support_status(
    sport: str = Query(default="kitesurf"),
    region_id: uuid.UUID | None = Query(default=None),
    horizon_bucket: str = Query(default="0_48h", pattern=r"^(0_48h|48_240h|seasonal)$"),
    db: Session = Depends(get_db),
) -> dict:
    """Read-only, scope-specific product gate report.

    It intentionally does not accept or activate evidence. Review and artifact
    registration remain separate operational steps, so an inspection request
    cannot mutate public decision support.
    """
    return {
        "sport": sport,
        "region_id": str(region_id) if region_id else None,
        "horizon_bucket": horizon_bucket,
        "capabilities": {
            capability: capability_status(
                db, capability, sport=sport, region_id=region_id,
                horizon_bucket=horizon_bucket,
            )
            for capability in CAPABILITIES
        },
    }


@router.get("/live-wind/operations")
def live_wind_operations(
    days: int = Query(default=14, ge=1, le=180),
    include_rasters: bool = True,
    db: Session = Depends(get_db),
) -> dict:
    """Internal-only rollout metrics and provider/raster/scheduler doctors."""
    from app.weather.live_wind_operations import build_live_wind_operations_report

    return build_live_wind_operations_report(
        db,
        days=days,
        include_rasters=include_rasters,
    )


@router.get("/live-wind/jobs")
def live_wind_jobs(
    status_filter: Literal[
        "queued", "processing", "retry_wait", "succeeded", "failed"
    ] | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=500),
    db: Session = Depends(get_db),
) -> dict:
    """Inspect durable shadow evidence; this endpoint is never public."""
    from app.models import WeatherLiveWindJob

    statement = select(WeatherLiveWindJob).order_by(
        WeatherLiveWindJob.created_at.desc(), WeatherLiveWindJob.id
    )
    if status_filter is not None:
        statement = statement.where(WeatherLiveWindJob.status == status_filter)
    rows = list(db.scalars(statement.limit(limit)).all())
    return {
        "items": [
            {
                "id": str(row.id),
                "spot_id": str(row.spot_id),
                "region": row.region_key,
                "terrain_class": row.terrain_class,
                "cycle_at": row.cycle_at,
                "rollout_stage": row.rollout_stage,
                "status": row.status,
                "attempt_count": row.attempt_count,
                "available_at": row.available_at,
                "claimed_at": row.claimed_at,
                "finished_at": row.finished_at,
                "error_class": row.error_class,
                "product_status": row.product_status,
                "station_count": row.station_count,
                "correction_magnitude_ms": row.correction_magnitude_ms,
                "conflict_index": row.conflict_index,
                "uncertainty_ms": row.uncertainty_ms,
                "confidence": row.confidence,
                "fallback_reason": row.fallback_reason,
                "duration_ms": row.duration_ms,
                "baseline_cache_hit": row.baseline_cache_hit,
                "exclusion_reasons": row.exclusion_reasons,
                "result": row.result_payload,
                "diagnostics": row.diagnostics,
            }
            for row in rows
        ],
        "public_effect": "none",
    }


class WindCellSelection(BaseModel):
    mode: Literal["automatic", "manual"]
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)


class WindDirectionGeometry(BaseModel):
    geometry_version: str = Field(min_length=1, max_length=80)
    start_areas: list[dict[str, Any]] = Field(default_factory=list, max_length=20)
    exclusions: list[dict[str, Any]] = Field(default_factory=list, max_length=16)
    conflicts: list[str] = Field(default_factory=list, max_length=40)
    expected_updated_at: datetime | None = None


@router.get("/spots/{spot_id}/wind-climatology")
def wind_climatology_status(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    cell = db.scalar(select(WindClimatologyCell).where(WindClimatologyCell.spot_id == spot_id))
    latest = db.scalar(select(WindClimatologyRun).where(WindClimatologyRun.spot_id == spot_id).order_by(WindClimatologyRun.created_at.desc()))
    active = db.scalar(select(WindClimatologyRun).where(WindClimatologyRun.spot_id == spot_id, WindClimatologyRun.is_active.is_(True)))
    return {
        "cell": None if cell is None else {"mode": cell.selection_mode, "spot": [cell.spot_lat, cell.spot_lon], "requested": [cell.requested_lat, cell.requested_lon], "actual": [cell.actual_lat, cell.actual_lon] if cell.actual_lat is not None else None, "distance_km": cell.distance_km, "model": cell.model, "resolution_degrees": cell.resolution_deg, "status": cell.status, "warnings": cell.warnings},
        "active": None if active is None else {"id": str(active.id), "period": [active.start_year, active.end_year], "activated_at": active.activated_at},
        "latest": None if latest is None else {"id": str(latest.id), "status": latest.status, "error": latest.error, "started_at": latest.started_at, "completed_at": latest.completed_at},
    }


@router.put("/spots/{spot_id}/wind-climatology/cell", status_code=202)
def update_wind_cell(spot_id: uuid.UUID, body: WindCellSelection, db: Session = Depends(get_db)) -> dict:
    from app.wind_climatology.service import set_cell
    try:
        run = set_cell(db, spot_id, mode=body.mode, lat=body.latitude, lon=body.longitude)
    except (LookupError, ValueError) as exc:
        raise HTTPException(status_code=404 if isinstance(exc, LookupError) else 422, detail=str(exc))
    return {"run_id": str(run.id), "status": run.status}


@router.post("/spots/{spot_id}/wind-climatology/recalculate", status_code=202)
def recalculate_wind_climatology(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    from app.wind_climatology.service import enqueue
    try:
        run, created = enqueue(db, spot_id, force=True)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return {"run_id": str(run.id), "status": run.status, "created": created}


@router.post("/spots/{spot_id}/wind-climatology-v3/runs", status_code=202)
def create_wind_climatology_v3_run(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    """Create a shadow-only run; processing is an explicit worker action."""
    from app.wind_climatology.v3_service import enqueue
    try:
        run, created = enqueue(db, spot_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return {"run_id": str(run.id), "status": run.status, "created": created, "public_effect": "none"}


@router.get("/spots/{spot_id}/wind-climatology-v3/status")
def wind_climatology_v3_status(spot_id: uuid.UUID, db: Session = Depends(get_db),
    principal: Principal = Depends(require_role("admin", "curator"))) -> dict:
    from app.wind_climatology.v3_service import status
    if db.get(Spot, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    result = status(db, spot_id)
    if principal.role != "admin":
        for key in ("latest", "active"):
            if result.get(key): result[key].pop("error", None)
    return result


@router.get("/spots/{spot_id}/wind-climatology-v3/directions")
def wind_climatology_v3_directions(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    if db.get(Spot, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    profile = _load(db, spot_id)
    return {
        **usable_direction_state(profile),
        "updated_at": profile.updated_at if profile else None,
        "convention": "meteorological_from",
        "sector_count": 16,
    }


@router.put("/spots/{spot_id}/wind-climatology-v3/directions/geometry")
def update_wind_climatology_v3_direction_geometry(spot_id: uuid.UUID, body: WindDirectionGeometry,
    db: Session = Depends(get_db), actor: str = Depends(get_actor)) -> dict:
    if db.get(Spot, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    profile = _load(db, spot_id) or SpotWeatherProfile(spot_id=spot_id)
    if profile.id and body.expected_updated_at:
        loaded = profile.updated_at if profile.updated_at.tzinfo else profile.updated_at.replace(tzinfo=timezone.utc)
        expected = body.expected_updated_at if body.expected_updated_at.tzinfo else body.expected_updated_at.replace(tzinfo=timezone.utc)
        if loaded != expected:
            raise HTTPException(status_code=409, detail="Die Richtungsgeometrie wurde zwischenzeitlich geändert.")
    before = usable_direction_state(profile)
    db.add(profile)
    geometry = body.model_dump(exclude={"expected_updated_at"})
    result = apply_geometry_to_profile(profile, geometry)
    profile.updated_at = datetime.now(timezone.utc)
    db.flush()
    after = usable_direction_state(profile)
    effective_changed = (
        before.get("windows") != after.get("windows")
        or before.get("effective") != after.get("effective")
    )
    run = None; created = False
    record_audit(db, spot_id, "usable_directions_geometry", {
        "before": {"status": before.get("status"), "effective": before.get("effective"), "sectors": before.get("sectors")},
        "after": {"status": after.get("status"), "effective": after.get("effective"), "sectors": after.get("sectors"), "missing": result.missing},
    }, actor)
    db.flush()
    if effective_changed and after["effective"]:
        from app.wind_climatology.v3_service import enqueue
        run, created = enqueue(db, spot_id)
    else:
        db.commit()
    db.refresh(profile)
    return {**usable_direction_state(profile), "updated_at": profile.updated_at,
        "run": None if run is None else {"id": str(run.id), "status": run.status, "created": created},
        "public_effect": "none"}


@router.post("/spots/{spot_id}/wind-climatology-v3/directions/recalculate")
def recalculate_wind_climatology_v3_directions(
    spot_id: uuid.UUID,
    db: Session = Depends(get_db),
    actor: str = Depends(get_actor),
) -> dict:
    profile = _load(db, spot_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Weather profile not found")
    before = usable_direction_state(profile)
    result = apply_geometry_to_profile(profile, profile.usable_direction_geometry or {})
    profile.updated_at = datetime.now(timezone.utc)
    record_audit(db, spot_id, "usable_directions_recalculated", {
        "before": {"status": before.get("status"), "effective": before.get("effective"), "sectors": before.get("sectors")},
        "after": {"status": result.status, "sectors": result.sectors, "missing": result.missing},
    }, actor)
    db.flush()
    run = None; created = False
    state = usable_direction_state(profile)
    if state["effective"] and (before.get("windows") != state["windows"] or not before.get("effective")):
        from app.wind_climatology.v3_service import enqueue
        run, created = enqueue(db, spot_id)
    else:
        db.commit()
    db.refresh(profile)
    return {**usable_direction_state(profile), "updated_at": profile.updated_at,
        "run": None if run is None else {"id": str(run.id), "status": run.status, "created": created},
        "public_effect": "none"}


@router.get("/spots/{spot_id}/wind-climatology-v3/cell")
def get_wind_climatology_v3_cell(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    from app.wind_climatology.v3_service import cell_view
    if db.get(Spot, spot_id) is None: raise HTTPException(status_code=404, detail="Spot not found")
    return {"cell": cell_view(db.scalar(select(WindClimatologyCell).where(WindClimatologyCell.spot_id == spot_id))), "public_effect": "none"}


@router.put("/spots/{spot_id}/wind-climatology-v3/cell", status_code=202)
def update_wind_climatology_v3_cell(spot_id: uuid.UUID, body: WindCellSelection,
    db: Session = Depends(get_db), actor: str = Depends(get_actor)) -> dict:
    from app.wind_climatology.v3_service import cell_view, set_cell
    try:
        cell, run, created = set_cell(db, spot_id, mode=body.mode, lat=body.latitude, lon=body.longitude)
    except LookupError as exc: raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc: raise HTTPException(status_code=422, detail=str(exc))
    if run:
        record_audit(db, spot_id, "wind_climatology_v3_cell", {"mode": body.mode,
            "requested": [cell.requested_lat, cell.requested_lon]}, actor)
        db.commit()
    return {"cell": cell_view(cell), "run": None if run is None else {"id": str(run.id), "status": run.status, "created": created}, "public_effect": "none"}


@router.get("/wind-climatology-v3/operations")
def wind_climatology_v3_operations(db: Session = Depends(get_db)) -> dict:
    from app.wind_climatology.v3_service import operations
    return operations(db)


@router.get("/spots/{spot_id}/wind-climatology-v3/variant")
def wind_climatology_v3_variant(spot_id: uuid.UUID, min_wind_kn: int = Query(15, ge=5, le=40), max_wind_kn: int = Query(20, ge=6, le=40), open_upper: bool = False, direction_mode: Literal["all", "usable"] = "all", db: Session = Depends(get_db)) -> dict:
    from app.wind_climatology.v3_service import variant
    try:
        return variant(db, spot_id, min_wind_kn=min_wind_kn, max_wind_kn=None if open_upper else max_wind_kn, direction_mode=direction_mode)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/spots/{spot_id}/wind-climatology-v3/compare")
def compare_wind_climatology_v2_v3(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    """Structural pilot comparison without changing or ranking public V2."""
    from app.wind_climatology.v3_service import status as v3_status, variant
    v2 = db.scalar(select(WindClimatologyRun).where(WindClimatologyRun.spot_id == spot_id, WindClimatologyRun.is_active.is_(True)))
    try:
        v3 = variant(db, spot_id, min_wind_kn=15, max_wind_kn=20, direction_mode="all")
    except LookupError:
        v3 = None
    return {"v2": None if v2 is None else {"run_id": str(v2.id), "method": "pooled_daylight_hours", "sections": len((v2.public_data or {}).get("sections", []))}, "v3": None if v3 is None else {"run_id": v3["run_id"], "method": "yearly_session_reliability", "weeks": len(v3["variant"]["weeks"])}, "status": v3_status(db, spot_id), "public_effect": "none"}


@router.get("/shadow-study/status")
def shadow_study_status(db: Session = Depends(get_db)) -> dict:
    """Sanitized internal diagnostics; no provider payloads or weights."""
    study = db.scalar(
        select(WeatherShadowStudy).order_by(WeatherShadowStudy.started_at.desc())
    )
    if study is None:
        return {"status": "not_started"}
    run = db.scalar(
        select(WeatherShadowRun)
        .where(WeatherShadowRun.study_id == study.id)
        .order_by(WeatherShadowRun.issued_at.desc())
    )
    points = (
        db.scalar(
            select(func.count())
            .select_from(WeatherShadowForecast)
            .where(WeatherShadowForecast.run_id == run.id)
        )
        if run
        else 0
    )
    variants = (
        db.execute(
            select(WeatherShadowForecast.variant, func.count())
            .where(WeatherShadowForecast.run_id == run.id)
            .group_by(WeatherShadowForecast.variant)
        ).all()
        if run
        else []
    )
    diagnostics = run.diagnostics if run else {}
    shadow_job = db.scalar(
        select(ForecastProcessingJob)
        .where(ForecastProcessingJob.kind == "weather_shadow_cycle")
        .order_by(ForecastProcessingJob.created_at.desc())
    )
    return {
        "study_version": study.version,
        "status": study.status,
        "last_run": run.finished_at if run else None,
        "forecast_points": points,
        "variants": {key: count for key, count in variants},
        "provider_status": {
            "gfs": "collected" if run else "pending",
            "icon_eu": diagnostics.get("icon_eu", "pending"),
        },
        "observation_status": "blocked_observation_source",
        "requests": diagnostics.get("requests", 0),
        "bytes": diagnostics.get("bytes", 0),
        "scheduler_job": {
            "id": str(shadow_job.id),
            "status": shadow_job.status,
            "attempt_count": shadow_job.attempt_count,
            "retries": max(shadow_job.attempt_count - 1, 0),
            "model_run": shadow_job.options.get("model_run"),
            "event": shadow_job.diagnostics.get("event"),
            "reference_spots": shadow_job.diagnostics.get("reference_spots", 5),
            "forecast_points": shadow_job.diagnostics.get("forecast_points", 0),
            "provider_requests": shadow_job.diagnostics.get("provider_requests", 0),
            "provider_bytes": shadow_job.diagnostics.get("provider_bytes", 0),
            "observation_points": shadow_job.diagnostics.get("observation_points", 0),
            "station_blocker": "blocked_observation_source",
            "started_at": shadow_job.started_at,
            "finished_at": shadow_job.finished_at,
            "duration_seconds": (
                shadow_job.finished_at - shadow_job.started_at
            ).total_seconds()
            if shadow_job.started_at and shadow_job.finished_at
            else None,
            "next_model_run": (
                datetime.fromisoformat(shadow_job.options["model_run"])
                + timedelta(hours=6)
            ).isoformat()
            if shadow_job.options.get("model_run")
            else None,
            "public_effect": "none",
        }
        if shadow_job
        else None,
    }


class SectorIn(BaseModel):
    start_deg: float = Field(ge=0, lt=360)
    end_deg: float = Field(ge=0, lt=360)
    speed_factor: float = Field(ge=0.50, le=1.60)
    direction_offset_deg: float = Field(default=0, ge=-15, le=15)
    version: int = Field(default=1, ge=1)
    # Profile editing may create candidates, but activation is exclusively the
    # version- and context-bound WP1 endpoint.
    enabled: bool = False
    note: str | None = Field(default=None, max_length=500)


class ReferencePointIn(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    source: str | None = Field(default=None, max_length=500)
    reason: str | None = Field(default=None, max_length=500)


class WeatherProfileIn(BaseModel):
    timezone: str | None = Field(default=None, max_length=64)
    elevation_m: float | None = Field(default=None, ge=-500)
    coastal_normal_deg: float | None = Field(default=None, ge=0, lt=360)
    exposure: Literal["sheltered", "neutral", "exposed"] | None = None
    roughness_length_m: float | None = Field(default=None, gt=0)
    land_reference: ReferencePointIn | None = None
    water_reference: ReferencePointIn | None = None
    quality_tier: Literal["coordinates", "coastal", "extended", "advanced"] = (
        "coordinates"
    )
    physics_version: str = Field(default="wind-v1", max_length=40)
    active: bool = True
    sectors: list[SectorIn] = Field(default_factory=list)
    expected_updated_at: datetime | None = None


class WeatherStationIn(BaseModel):
    provider: Literal["dwd", "dmi", "knmi", "awc_metar"]
    provider_station_id: str = Field(min_length=1, max_length=80)
    wigos_id: str | None = Field(default=None, max_length=80)
    icao_id: str | None = Field(default=None, max_length=16)
    name: str | None = Field(default=None, max_length=160)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    distance_km: float | None = Field(default=None, ge=0, le=100)
    active: bool = True
    elevation_m: float | None = None
    measurement_height_m: float | None = Field(default=None, ge=0, le=300)
    license: str | None = Field(default=None, max_length=160)
    provenance: dict = Field(default_factory=dict)
    setting_class: Literal["coastal", "inland", "unknown"] = "unknown"
    exposure_status: Literal["passed", "limited", "failed", "unknown"] = "unknown"
    representativeness_status: Literal["passed", "failed", "unreviewed"] = "unreviewed"
    recommended: bool = False
    approved: bool = False
    blocked: bool = False
    decision_reason: str | None = Field(default=None, max_length=500)


def _missing(body: WeatherProfileIn) -> list[str]:
    required = {
        "timezone": body.timezone,
        "elevation_m": body.elevation_m,
        "coastal_normal_deg": body.coastal_normal_deg,
    }
    return [name for name, value in required.items() if value is None or value == ""]


def _intervals(sector: SectorIn) -> list[tuple[float, float]]:
    if sector.start_deg <= sector.end_deg:
        return [(sector.start_deg, sector.end_deg)]
    return [(sector.start_deg, 360.0), (0.0, sector.end_deg)]


def _overlap(left: SectorIn, right: SectorIn) -> bool:
    return any(
        max(a, c) < min(b, d) or max(a, c) == min(b, d)
        for a, b in _intervals(left)
        for c, d in _intervals(right)
    )


def _enabled_sector_identities(sectors) -> list[tuple]:
    return sorted(
        (
            round(float(sector.start_deg), 6),
            round(float(sector.end_deg), 6),
            round(float(sector.speed_factor), 6),
            round(float(sector.direction_offset_deg), 6),
            int(sector.version),
            sector.note,
        )
        for sector in sectors
        if sector.enabled and is_forecast_sector(sector)
    )


def _view(profile: SpotWeatherProfile) -> dict:
    return {
        "id": str(profile.id),
        "spot_id": str(profile.spot_id),
        "timezone": profile.timezone,
        "elevation_m": profile.elevation_m,
        "coastal_normal_deg": profile.coastal_normal_deg,
        "exposure": profile.exposure,
        "roughness_length_m": profile.roughness_length_m,
        "land_reference": profile.land_reference,
        "water_reference": profile.water_reference,
        "quality_tier": profile.quality_tier,
        "physics_version": profile.physics_version,
        "updated_at": profile.updated_at.isoformat(),
        "active": profile.active,
        "sectors": [
            {
                "id": str(s.id),
                "start_deg": s.start_deg,
                "end_deg": s.end_deg,
                "speed_factor": s.speed_factor,
                "direction_offset_deg": s.direction_offset_deg,
                "version": s.version,
                "enabled": s.enabled,
                "note": s.note,
            }
            for s in profile.sectors
            if is_forecast_sector(s)
        ],
    }


def _load(db: Session, spot_id: uuid.UUID) -> SpotWeatherProfile | None:
    return db.scalar(
        select(SpotWeatherProfile)
        .where(SpotWeatherProfile.spot_id == spot_id)
        .options(selectinload(SpotWeatherProfile.sectors))
    )


@router.get("/profiles")
def list_profiles(
    country: str | None = None, state: str | None = None, db: Session = Depends(get_db)
) -> dict:
    stmt = (
        select(Spot, Region, SpotWeatherProfile)
        .outerjoin(Region, Spot.region_id == Region.id)
        .outerjoin(SpotWeatherProfile, SpotWeatherProfile.spot_id == Spot.id)
        .order_by(Spot.name)
    )
    if country:
        stmt = stmt.where(Region.country == country.upper())
    items = []
    for spot, region, profile in db.execute(stmt):
        missing = (
            []
            if profile and profile.quality_tier == "coordinates"
            else [
                name
                for name, value in {
                    "timezone": profile.timezone if profile else None,
                    "elevation_m": profile.elevation_m if profile else None,
                    "coastal_normal_deg": profile.coastal_normal_deg
                    if profile
                    else None,
                }.items()
                if value is None
            ]
        )
        profile_state = (
            "none"
            if profile is None
            else (
                "coordinates"
                if profile.quality_tier == "coordinates"
                else "advanced"
                if profile.quality_tier == "advanced"
                else "complete"
                if not missing
                else "incomplete"
            )
        )
        if state and profile_state != state:
            continue
        items.append(
            {
                "spot_id": str(spot.id),
                "spot_name": spot.name,
                "region": region.name if region else None,
                "country": region.country if region else None,
                "quality_tier": profile.quality_tier if profile else None,
                "profile_state": profile_state,
                "missing": missing,
                "active": profile.active if profile else False,
                "direction_status": usable_direction_state(profile)["status"],
                "direction_missing": usable_direction_state(profile)["missing"],
                "updated_at": profile.updated_at.isoformat() if profile else None,
            }
        )
    return {"items": items, "total": len(items)}


@router.get("/spots/{spot_id}/profile")
def get_profile(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    profile = _load(db, spot_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Weather profile not found")
    return _view(profile)


@router.put("/spots/{spot_id}/profile")
def put_profile(
    spot_id: uuid.UUID,
    body: WeatherProfileIn,
    db: Session = Depends(get_db),
    actor: str = Depends(get_actor),
    cache: Cache = Depends(get_cache),
) -> dict:
    spot = db.scalar(select(Spot).where(Spot.id == spot_id).with_for_update())
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    if body.timezone:
        try:
            ZoneInfo(body.timezone)
        except ZoneInfoNotFoundError:
            raise HTTPException(
                status_code=422, detail={"timezone": "Ungültige IANA-Zeitzone."}
            )
    missing = _missing(body)
    if body.quality_tier != "coordinates" and missing:
        raise HTTPException(
            status_code=422,
            detail={name: "Pflichtfeld für diese Qualitätsstufe." for name in missing},
        )
    enabled = [sector for sector in body.sectors if sector.enabled]
    if any(sector.note == WIND_CLIMATOLOGY_V3_NOTE for sector in body.sectors):
        raise HTTPException(
            status_code=422,
            detail={
                "sectors": (
                    "Windklimatologie-V3-Richtungen werden ausschließlich über "
                    "ihren eigenen Endpunkt verwaltet."
                )
            },
        )
    for index, left in enumerate(enabled):
        if any(_overlap(left, right) for right in enabled[index + 1 :]):
            raise HTTPException(
                status_code=422,
                detail={
                    "sectors": "Aktive Windsektoren dürfen sich nicht überschneiden."
                },
            )
    if body.quality_tier == "advanced":
        raise HTTPException(
            status_code=422,
            detail={
                "quality_tier": "Advanced bleibt bis zur fachlichen Validierung deaktiviert."
            },
        )
    profile = db.scalar(
        select(SpotWeatherProfile)
        .where(SpotWeatherProfile.spot_id == spot_id)
        .options(selectinload(SpotWeatherProfile.sectors))
        .with_for_update()
    ) or SpotWeatherProfile(spot_id=spot_id)
    directions_were_effective = usable_direction_state(profile)["effective"]
    if _enabled_sector_identities(body.sectors) != _enabled_sector_identities(
        profile.sectors
    ):
        raise HTTPException(
            status_code=422,
            detail={
                "sectors": (
                    "Aktive Forecast-Sektoren dürfen nur über den "
                    "WP1-Gate-Endpunkt geändert werden."
                )
            },
        )
    if profile.id and body.expected_updated_at:
        loaded = (
            profile.updated_at
            if profile.updated_at.tzinfo
            else profile.updated_at.replace(tzinfo=timezone.utc)
        )
        expected = (
            body.expected_updated_at
            if body.expected_updated_at.tzinfo
            else body.expected_updated_at.replace(tzinfo=timezone.utc)
        )
        if loaded != expected:
            raise HTTPException(
                status_code=409,
                detail="Das Wetterprofil wurde zwischenzeitlich geändert.",
            )
    db.add(profile)
    for field in (
        "timezone",
        "elevation_m",
        "coastal_normal_deg",
        "exposure",
        "roughness_length_m",
        "land_reference",
        "water_reference",
        "quality_tier",
        "physics_version",
        "active",
    ):
        value = getattr(body, field)
        setattr(
            profile,
            field,
            value.model_dump() if isinstance(value, ReferencePointIn) else value,
        )
    # Relationship-only edits would otherwise leave the profile revision
    # unchanged and defeat expected_updated_at on the next editor request.
    profile.updated_at = datetime.now(timezone.utc)
    profile.sectors = []
    # Candidate rows are versioned and may be posted back unchanged. Retire the
    # old correction rows before inserting their replacements with the same key.
    db.flush()
    profile.sectors.extend(
        SpotWeatherSector(**sector.model_dump()) for sector in body.sectors
    )
    db.flush()
    invalidated = db.execute(
        update(ForecastSnapshot)
        .where(
            ForecastSnapshot.spot_id == spot_id,
            ForecastSnapshot.active.is_(True),
        )
        .values(active=False)
    )
    record_audit(
        db,
        spot_id,
        "weather_profile_updated",
        {"snapshots_invalidated": max(0, invalidated.rowcount or 0)},
        actor,
    )
    db.commit()
    directions_are_effective = usable_direction_state(profile)["effective"]
    if directions_are_effective and not directions_were_effective:
        from app.wind_climatology.v3_service import enqueue

        enqueue(db, spot_id)
    from app.live.public_cache import invalidate_public_weather

    invalidate_public_weather(cache, spot_id)
    db.refresh(profile)
    return _view(profile)


@router.get("/spots/{spot_id}/diagnostics")
def diagnostics(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    try:
        data = live_service.get_forecast_series(spot_id, 10, db=db)
        for day in data.get("days", []):
            for hour in day.get("hours", []):
                hour.pop("_weights", None)
        profile = db.scalar(
            select(SpotGeoProfileVersion).where(
                SpotGeoProfileVersion.spot_id == spot_id,
                SpotGeoProfileVersion.active.is_(True),
            )
        )
        snapshot = db.scalar(
            select(ForecastSnapshot).where(
                ForecastSnapshot.spot_id == spot_id, ForecastSnapshot.active.is_(True)
            )
        )
        latest_job = db.scalar(
            select(ForecastProcessingJob)
            .where(ForecastProcessingJob.spot_id == spot_id)
            .order_by(ForecastProcessingJob.created_at.desc())
        )
        shadow = db.scalar(
            select(SpotGeoShadowProfile).where(
                SpotGeoShadowProfile.spot_id == spot_id,
                SpotGeoShadowProfile.active_shadow.is_(True),
            )
        )
        shadow_sectors = (
            []
            if shadow is None
            else db.scalars(
                select(SpotGeoShadowSector)
                .where(SpotGeoShadowSector.shadow_profile_id == shadow.id)
                .order_by(SpotGeoShadowSector.sector_index)
            ).all()
        )
        data["publisher"] = {
            "geo_profile": None
            if profile is None
            else {
                "status": profile.status,
                "version": profile.version,
                "algorithm_version": profile.algorithm_version,
                "quality": profile.quality,
                "sources": profile.sources,
                "warnings": profile.warnings,
                "profile": profile.profile,
                "last_successful_at": profile.updated_at.isoformat(),
            },
            "snapshot": None
            if snapshot is None
            else {
                "id": str(snapshot.id),
                "generated_at": snapshot.generated_at.isoformat(),
                "valid_until": snapshot.valid_until.isoformat(),
                "quality_level": snapshot.quality_level,
                "fallback_status": snapshot.fallback_status,
                "internal": snapshot.internal,
            },
            "job": None if latest_job is None else _job_view(latest_job),
            "shadow_profile": None
            if shadow is None
            else {
                "id": str(shadow.id),
                "status": shadow.status,
                "profile_class": shadow.profile_class,
                "algorithm_version": shadow.algorithm_version,
                "analysis": shadow.analysis,
                "metrics": shadow.metrics,
                "warnings": shadow.warnings,
                "sectors": [
                    {
                        "index": s.sector_index,
                        "center_deg": s.center_deg,
                        "status": s.status,
                        "features": s.features,
                        "quality": s.quality,
                    }
                    for s in shadow_sectors
                ],
            },
        }
        return data
    except LookupError:
        raise HTTPException(status_code=404, detail="Spot not found")


def _job_view(job: ForecastProcessingJob) -> dict:
    return {
        "id": str(job.id),
        "spot_id": str(job.spot_id) if job.spot_id else None,
        "kind": job.kind,
        "status": job.status,
        "progress": job.progress,
        "error": job.error,
        "options": job.options,
        "diagnostics": job.diagnostics,
        "created_at": job.created_at.isoformat(),
        "started_at": job.started_at.isoformat() if job.started_at else None,
        "finished_at": job.finished_at.isoformat() if job.finished_at else None,
    }


def _run_job_in_new_session(job_id: uuid.UUID) -> None:
    from app.db.session import SessionLocal
    from app.forecast.publisher import run_job

    with SessionLocal() as session:
        run_job(session, job_id)


@router.post("/spots/{spot_id}/recalculate")
def recalculate(
    spot_id: uuid.UUID,
    background: BackgroundTasks,
    rebuild_profile: bool = False,
    db: Session = Depends(get_db),
    actor=Depends(require_role("admin", "curator")),
) -> dict:
    if db.get(Spot, spot_id) is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    from app.forecast.publisher import enqueue

    job = enqueue(
        db,
        spot_id,
        requested_by=getattr(actor, "email", None) or str(actor),
        rebuild_profile=rebuild_profile,
        reason="manual",
    )
    if job.status == "queued":
        background.add_task(_run_job_in_new_session, job.id)
    return _job_view(job)


@router.get("/jobs/{job_id}")
def job_status(job_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    job = db.get(ForecastProcessingJob, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Forecast job not found")
    return _job_view(job)


@router.get("/batch/preview")
def batch_preview(
    stale_only: bool = True,
    limit: int = Query(10, ge=1, le=100),
    db: Session = Depends(get_db),
) -> dict:
    from app.forecast.geodata import CopernicusDemAdapter, WorldCoverAdapter
    from geoalchemy2.shape import to_shape

    spots = db.scalars(select(Spot).order_by(Spot.name).limit(limit)).all()
    spot_ids = [spot.id for spot in spots]
    profiles = (
        db.scalars(
            select(SpotGeoProfileVersion).where(
                SpotGeoProfileVersion.spot_id.in_(spot_ids),
                SpotGeoProfileVersion.active.is_(True),
            )
            .order_by(SpotGeoProfileVersion.version.desc())
        ).all()
        if spot_ids
        else []
    )
    profiles_by_spot: dict[uuid.UUID, SpotGeoProfileVersion] = {}
    for profile in profiles:
        profiles_by_spot.setdefault(profile.spot_id, profile)
    items = []
    for spot in spots:
        profile = profiles_by_spot.get(spot.id)
        if stale_only and profile is not None and profile.status == "ready":
            continue
        point = to_shape(spot.location)
        items.append(
            {
                "spot_id": str(spot.id),
                "spot_name": spot.name,
                "profile_status": profile.status if profile else "missing",
                "profile_class": profile.quality if profile else None,
                "required_sources": ["cop-dem-glo30", "worldcover-2021"],
                "tiles": {
                    "dem": CopernicusDemAdapter.tile(point.y, point.x),
                    "worldcover": WorldCoverAdapter.tile(point.y, point.x),
                },
                "access_obstacles": ["CDSE CCM credentials/licence required"],
            }
        )
    return {"items": items, "total": len(items), "limit": limit}


@router.post("/batch/recalculate")
def batch_recalculate(
    background: BackgroundTasks,
    limit: int = Query(10, ge=1, le=10),
    db: Session = Depends(get_db),
    actor=Depends(require_role("admin")),
) -> dict:
    from app.forecast.publisher import enqueue

    spots = db.scalars(select(Spot).order_by(Spot.updated_at).limit(limit)).all()
    jobs = []
    for spot in spots:
        job = enqueue(
            db,
            spot.id,
            requested_by=getattr(actor, "email", None) or str(actor),
            rebuild_profile=True,
            reason="batch",
        )
        jobs.append(_job_view(job))
        if job.status == "queued":
            background.add_task(_run_job_in_new_session, job.id)
    return {"jobs": jobs, "count": len(jobs), "rate_limit": limit}


@router.put("/spots/{spot_id}/station")
def put_station(
    spot_id: uuid.UUID, body: WeatherStationIn, db: Session = Depends(get_db),
    actor: Principal = Depends(get_actor),
) -> dict:
    spot = db.get(Spot, spot_id)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    station = db.scalar(
        select(WeatherStation).where(
            WeatherStation.spot_id == spot_id,
            WeatherStation.provider == body.provider,
            WeatherStation.provider_station_id == body.provider_station_id,
        )
    ) or WeatherStation(
        spot_id=spot_id,
        provider=body.provider,
        provider_station_id=body.provider_station_id,
    )
    provider_metadata = {
        "wigos_id", "icao_id", "measurement_height_m", "license", "provenance"
    }
    for field, value in body.model_dump().items():
        if field in provider_metadata and field not in body.model_fields_set:
            continue
        setattr(station, field, value)
    spot_lat, spot_lon = live_service._spot_coords(spot)
    station.distance_km = live_service.distance_km(spot_lat, spot_lon, body.latitude, body.longitude)
    db.add(station)
    record_audit(db, spot_id, "weather_station_configured", {
        "provider": body.provider, "provider_station_id": body.provider_station_id,
        "distance_km": round(station.distance_km, 3), "active": body.active,
    }, getattr(actor, "email", None) or str(actor))
    db.commit()
    db.refresh(station)
    return {
        "id": str(station.id),
        **body.model_dump(),
        **{field: getattr(station, field) for field in provider_metadata},
    }


@router.get("/spots/{spot_id}/calibration")
def get_calibration(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    stations = db.scalars(
        select(WeatherStation).where(WeatherStation.spot_id == spot_id)
    ).all()
    rows = db.scalars(
        select(WeatherModelCalibration).where(
            WeatherModelCalibration.spot_id == spot_id
        )
    ).all()
    station_ids = [station.id for station in stations]
    latest_observations: dict[uuid.UUID, WeatherObservation | None] = {
        station_id: None for station_id in station_ids
    }
    if station_ids:
        ranked_observations = (
            select(
                WeatherObservation.id.label("observation_id"),
                func.row_number()
                .over(
                    partition_by=WeatherObservation.station_id,
                    order_by=(
                        WeatherObservation.observed_at.desc(),
                        WeatherObservation.id.desc(),
                    ),
                )
                .label("station_rank"),
            )
            .where(WeatherObservation.station_id.in_(station_ids))
            .subquery()
        )
        observations = db.scalars(
            select(WeatherObservation)
            .join(
                ranked_observations,
                ranked_observations.c.observation_id == WeatherObservation.id,
            )
            .where(ranked_observations.c.station_rank == 1)
        ).all()
        latest_observations.update(
            {observation.station_id: observation for observation in observations}
        )
    return {
        "stations": [
            {
                "id": str(s.id),
                "provider": s.provider,
                "provider_station_id": s.provider_station_id,
                "wigos_id": s.wigos_id,
                "icao_id": s.icao_id,
                "name": s.name,
                "latitude": s.latitude,
                "longitude": s.longitude,
                "elevation_m": s.elevation_m,
                "measurement_height_m": s.measurement_height_m,
                "license": s.license,
                "provenance": s.provenance,
                "distance_km": s.distance_km,
                "active": s.active,
                "recommended": s.recommended, "approved": s.approved, "blocked": s.blocked,
                "setting_class": s.setting_class, "exposure_status": s.exposure_status,
                "representativeness_status": s.representativeness_status,
                "decision_reason": s.decision_reason, "last_import_at": s.last_import_at.isoformat() if s.last_import_at else None,
                "last_observation_at": latest_observations[s.id].observed_at.isoformat() if latest_observations[s.id] else None,
                "observation_type": "measurement" if latest_observations[s.id] else None,
            }
            for s in stations
        ],
        "models": [
            {
                "model_id": r.model_id,
                "lead_bucket": r.lead_bucket,
                "sample_count": r.sample_count,
                "bias_ms": r.bias_ms,
                "mae_ms": r.mae_ms,
                "weight_multiplier": r.weight_multiplier,
                "active": r.sample_count >= 30,
                "rmse_ms": None,
                "direction_mae_deg": None,
            }
            for r in rows
        ],
    }


@router.get("/verification/runs")
def verification_runs(limit: int = Query(default=10, ge=1, le=50), db: Session = Depends(get_db)) -> dict:
    """Recent verification runs with aggregate error, newest first, for before/after review."""
    recent = db.execute(
        select(
            ForecastVerificationScore.run_id,
            ForecastVerificationScore.variant,
            func.max(ForecastVerificationScore.computed_at).label("computed_at"),
            func.count(func.distinct(ForecastVerificationScore.spot_id)).label("spots"),
            func.count().label("rows"),
            func.avg(ForecastVerificationScore.mae_ms).label("avg_mae_ms"),
            func.avg(ForecastVerificationScore.rmse_ms).label("avg_rmse_ms"),
            func.avg(ForecastVerificationScore.bias_ms).label("avg_bias_ms"),
        )
        .group_by(ForecastVerificationScore.run_id, ForecastVerificationScore.variant)
        .order_by(func.max(ForecastVerificationScore.computed_at).desc())
        .limit(limit)
    ).all()
    gates = db.scalars(
        select(ForecastSectorGateEvidence)
        .order_by(ForecastSectorGateEvidence.computed_at.desc())
        .limit(limit)
    ).all()
    return {
        "runs": [
            {
                "run_id": str(row.run_id), "variant": row.variant,
                "computed_at": row.computed_at.isoformat() if row.computed_at else None,
                "spots": int(row.spots), "rows": int(row.rows),
                "avg_mae_ms": round(row.avg_mae_ms, 3) if row.avg_mae_ms is not None else None,
                "avg_rmse_ms": round(row.avg_rmse_ms, 3) if row.avg_rmse_ms is not None else None,
                "avg_bias_ms": round(row.avg_bias_ms, 3) if row.avg_bias_ms is not None else None,
            }
            for row in recent
        ],
        "gates": [
            {
                "run_id": str(row.run_id),
                "spot_id": str(row.spot_id),
                "candidate_version": row.candidate_version,
                "status": row.status,
                "reason": row.reason,
                "mae_drop_ms": row.mae_drop_ms,
                "ci_lower_ms": row.ci_lower_ms,
                "ci_upper_ms": row.ci_upper_ms,
                "unique_valid_times": row.unique_valid_times,
                "distinct_days": row.distinct_days,
                "training_window_end": (
                    row.training_window_end.isoformat()
                    if row.training_window_end
                    else None
                ),
                "computed_at": row.computed_at.isoformat(),
            }
            for row in gates
        ],
    }


@router.get("/spots/{spot_id}/station-selection")
def station_selection(
    spot_id: uuid.UUID,
    wind_direction_deg: float | None = Query(default=None, ge=0, lt=360),
    db: Session = Depends(get_db),
) -> dict:
    """Explain every candidate, hard exclusion and weight; computes no correction."""
    from app.weather.station_selection import select_stations_for_spot

    try:
        return select_stations_for_spot(
            db, spot_id, wind_direction_deg=wind_direction_deg
        ).payload()
    except LookupError:
        raise HTTPException(status_code=404, detail="Spot not found")


@router.get("/observation-coverage")
def observation_coverage(db: Session = Depends(get_db)) -> dict:
    """Configured public-station coverage and current sanitized import errors."""
    from app.weather.coverage import build_database_coverage_report

    return build_database_coverage_report(db)


@router.get("/stations/{station_id}/model-residuals")
def station_model_residuals(
    station_id: uuid.UUID,
    limit: int = Query(default=50, ge=1, le=500),
    db: Session = Depends(get_db),
) -> dict:
    """Reproducible station-minus-raw-model evidence; never a served correction."""
    from app.models import WeatherStationModelResidual

    if db.get(WeatherStation, station_id) is None:
        raise HTTPException(status_code=404, detail="Weather station not found")
    rows = db.scalars(
        select(WeatherStationModelResidual)
        .where(WeatherStationModelResidual.station_id == station_id)
        .order_by(
            WeatherStationModelResidual.observed_at.desc(),
            WeatherStationModelResidual.created_at.desc(),
        )
        .limit(limit)
    ).all()
    return {
        "station_id": str(station_id),
        "items": [
            {
                "id": str(row.id),
                "observation_id": str(row.observation_id),
                "analysis_id": row.analysis_id,
                "calculation_version": row.calculation_version,
                "baseline_version": row.baseline_version,
                "analyzed_at": row.analyzed_at.isoformat(),
                "observed_at": row.observed_at.isoformat(),
                "model_runs": row.model_runs,
                "model_members": row.model_members,
                "raw_model_vector": row.raw_model_vector,
                "expected_station_vector": row.expected_station_vector,
                "measurement_vector": row.measurement_vector,
                "residual_vector": row.residual_vector,
                "gust_evidence": row.gust_evidence,
                "station_profile_id": (
                    str(row.station_profile_id) if row.station_profile_id else None
                ),
                "station_profile_version": row.station_profile_version,
                "physics_version": row.physics_version,
                "physics_applied": row.physics_applied,
                "model_member_count": row.model_member_count,
                "representativeness_uncertainty": (
                    row.representativeness_uncertainty
                ),
                "qc_status": row.qc_status,
                "qc_reasons": row.qc_reasons,
                "configuration": row.configuration,
            }
            for row in rows
        ],
    }


@router.get("/spots/{spot_id}/verification")
def spot_verification_scores(
    spot_id: uuid.UUID,
    run_id: uuid.UUID | None = None,
    variant: str = "raw",
    db: Session = Depends(get_db),
) -> dict:
    """Raw-forecast bias/MAE/RMSE for a spot by model, lead-time bucket and 30-degree sector."""
    if run_id is None:
        run_id = db.scalar(
            select(ForecastVerificationScore.run_id)
            .where(ForecastVerificationScore.spot_id == spot_id,
                   ForecastVerificationScore.variant == variant)
            .order_by(ForecastVerificationScore.computed_at.desc())
            .limit(1)
        )
    if run_id is None:
        return {"spot_id": str(spot_id), "run_id": None, "variant": variant, "scores": []}
    rows = db.scalars(
        select(ForecastVerificationScore)
        .where(ForecastVerificationScore.spot_id == spot_id,
               ForecastVerificationScore.run_id == run_id,
               ForecastVerificationScore.variant == variant)
        .order_by(ForecastVerificationScore.model_id,
                  ForecastVerificationScore.lead_bucket,
                  ForecastVerificationScore.direction_sector)
    ).all()
    gate = db.scalar(
        select(ForecastSectorGateEvidence).where(
            ForecastSectorGateEvidence.spot_id == spot_id,
            ForecastSectorGateEvidence.run_id == run_id,
        )
    )
    return {
        "spot_id": str(spot_id), "run_id": str(run_id), "variant": variant,
        "computed_at": rows[0].computed_at.isoformat() if rows else None,
        "gate": None if gate is None else {
            "candidate_version": gate.candidate_version,
            "status": gate.status,
            "reason": gate.reason,
            "matched_forecasts": gate.matched_forecasts,
            "unique_valid_times": gate.unique_valid_times,
            "distinct_days": gate.distinct_days,
            "baseline_mae_ms": gate.baseline_mae_ms,
            "candidate_mae_ms": gate.candidate_mae_ms,
            "mae_drop_ms": gate.mae_drop_ms,
            "ci_lower_ms": gate.ci_lower_ms,
            "ci_upper_ms": gate.ci_upper_ms,
            "training_window_end": (
                gate.training_window_end.isoformat()
                if gate.training_window_end
                else None
            ),
            "policy": gate.policy,
        },
        "scores": [
            {
                "model_id": r.model_id, "lead_bucket": r.lead_bucket,
                "direction_sector": r.direction_sector,
                "sector_deg": [r.direction_sector * 30, r.direction_sector * 30 + 30],
                "sample_count": r.sample_count, "bias_ms": r.bias_ms,
                "mae_ms": r.mae_ms, "rmse_ms": r.rmse_ms,
                "direction_mae_deg": r.direction_mae_deg, "gust_mae_ms": r.gust_mae_ms,
            }
            for r in rows
        ],
    }


@router.post("/spots/{spot_id}/sectors/activate")
def activate_sectors(
    spot_id: uuid.UUID,
    version: int = Query(..., ge=1),
    run_id: uuid.UUID = Query(...),
    min_bias_drop: float | None = Query(default=None, ge=0),
    reason: str | None = None,
    db: Session = Depends(get_db),
    actor: str = Depends(get_actor),
    cache: Cache = Depends(get_cache),
) -> dict:
    """Activate one complete candidate authorized by a current WP1 gate run.

    Flips the given version's rows to enabled=True and deactivates any previously
    active version. The run must score this exact version in the current serving
    context and meet ``min_bias_drop``. The producer runner only ever writes
    enabled=False candidates.
    """
    from app.weather.sector_activation import activate_spot_sectors

    try:
        return activate_spot_sectors(
            db,
            spot_id,
            version,
            actor=actor,
            gate_run_id=run_id,
            min_bias_drop=min_bias_drop,
            reason=reason,
            cache=cache,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/spots/{spot_id}/operations")
def weather_wave_operations(spot_id: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    """Read model, cell, validation, job and publication state without implying inactive layers are live."""
    from app.config import get_settings
    from app.spatial_fields.forecast_profile import wave_model_keys
    from app.spatial_fields.spot_forecast import active_wave_publication_ids

    spot = db.get(Spot, spot_id)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    snapshot = db.scalar(select(ForecastSnapshot).where(
        ForecastSnapshot.spot_id == spot_id, ForecastSnapshot.active.is_(True)
    ).order_by(ForecastSnapshot.generated_at.desc()))
    jobs = db.scalars(select(ForecastProcessingJob).where(
        ForecastProcessingJob.spot_id == spot_id
    ).order_by(ForecastProcessingJob.created_at.desc()).limit(20)).all()
    calibration = get_calibration(spot_id, db)
    marine = ((snapshot.internal or {}).get("marine") if snapshot else None) or {}
    profile = getattr(spot, "weather_profile", None)
    settings = get_settings()
    wave_publication_ids = active_wave_publication_ids(db, settings=settings)
    wave_public = bool(
        settings.wave_field_public_enabled and wave_publication_ids
    )
    return {
        "spot_id": str(spot_id),
        "public_point_forecast": {"enabled": True, "path": "open_meteo_transition", "observation_type": "forecast"},
        "wind_cell": marine.get("requested_coordinate"),
        "marine_cell": marine.get("used_coordinate"),
        "marine_grid_distance_km": marine.get("grid_distance_km"),
        "coastal_normal_deg": getattr(profile, "coastal_normal_deg", None),
        "geometry_version": getattr(profile, "physics_version", None),
        "bathymetry": None,
        "calibration": calibration,
        "active_snapshot": None if snapshot is None else {
            "id": str(snapshot.id), "generated_at": snapshot.generated_at.isoformat(),
            "valid_until": snapshot.valid_until.isoformat(), "stale": snapshot.valid_until < datetime.now(timezone.utc),
            "quality_level": snapshot.quality_level, "fallback_status": snapshot.fallback_status,
        },
        "jobs": [_job_view(job) for job in jobs],
        "layers": {
            "wind_field": {"public": False, "reason": "No gridded provider publication configured"},
            "wave_field": {
                "public": wave_public,
                "reason": (
                    None
                    if wave_public
                    else "No active EWAM/GWAM/GFS-Wave publication is available."
                    if settings.wave_field_public_enabled
                    else "Wave-field publication is disabled."
                ),
                "models": list(wave_model_keys(settings)),
                "active_publication_ids": list(wave_publication_ids),
                "verification": "parallel_shadow",
            },
            "nearshore": {"public": False, "reason": "Bathymetry and holdout validation gates not passed"},
        },
    }


@router.post("/spots/{spot_id}/station/auto")
def auto_station(
    spot_id: uuid.UUID,
    provider: Literal["dwd", "dmi", "awc_metar"] = "dwd",
    db: Session = Depends(get_db), actor: Principal = Depends(get_actor),
) -> dict:
    """Recommend catalogue entries for operator setup, not runtime analysis selection."""
    from app.config import get_settings
    from app.weather.providers.common import nearest_stations
    from app.weather.providers import awc_metar, dmi, dwd

    spot = db.get(Spot, spot_id)
    if spot is None:
        raise HTTPException(status_code=404, detail="Spot not found")
    lat, lon = live_service._spot_coords(spot)
    catalog_fetchers = {
        "dwd": dwd.fetch_stations,
        "dmi": dmi.fetch_stations,
        "awc_metar": awc_metar.fetch_stations,
    }
    catalogue = catalog_fetchers[provider]()
    candidates = nearest_stations(
        lat, lon, catalogue, limit=3, max_km=get_settings().weather_station_match_max_km
    )
    if not candidates:
        raise HTTPException(
            status_code=404, detail="No suitable official wind station in range"
        )
    selected, distance = candidates[0]
    station = db.scalar(
        select(WeatherStation).where(
            WeatherStation.spot_id == spot_id,
            WeatherStation.provider == provider,
            WeatherStation.provider_station_id == selected.station_id,
        )
    ) or WeatherStation(
        spot_id=spot_id, provider=provider, provider_station_id=selected.station_id
    )
    station.name, station.latitude, station.longitude = (
        selected.name,
        selected.latitude,
        selected.longitude,
    )
    station.distance_km, station.active = round(distance, 3), True
    station.elevation_m = selected.elevation_m
    station.wigos_id = selected.wigos_id
    station.icao_id = selected.icao_id
    station.measurement_height_m = selected.measurement_height_m
    station.license = selected.license
    station.provenance = selected.provenance
    station.recommended = True
    station.approved = False
    station.representativeness_status = "unreviewed"
    db.add(station)
    record_audit(db, spot_id, "weather_station_recommended", {
        "provider": provider, "provider_station_id": selected.station_id,
        "distance_km": round(distance, 3), "approved": False,
    }, getattr(actor, "email", None) or str(actor))
    db.commit()
    return {
        "selected": {
            "station_id": selected.station_id,
            "name": selected.name,
            "distance_km": round(distance, 2),
        },
        "candidates": [
            {
                "station_id": item.station_id,
                "name": item.name,
                "distance_km": round(km, 2),
            }
            for item, km in candidates
        ],
    }
