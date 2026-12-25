"""Idempotent jobs and atomic public snapshot activation."""

from __future__ import annotations
import hashlib
import logging
import os
from datetime import datetime, timedelta, timezone
from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import load_only, noload

from app.forecast import CONSENSUS_VERSION, PHYSICS_VERSION
from app.forecast.geoprofile import ensure_profile
from app.forecast.registry import public_attributions
from app.live import service as legacy
from app.live.cache import default_cache
from app.live.client import default_client
from app.live.public_cache import public_weather_generation, set_public_forecast
from app.models import ForecastProcessingJob, ForecastSnapshot, Spot
from app.schemas.live import ForecastSeriesRead
from app.live.weather_contract import FORECAST_PRODUCT_VERSION, WEATHER_CONTRACT_VERSION
from app.weather.serving_context import serving_context_hash
from app.config import get_settings
from app.spatial_fields.spot_forecast import apply_spot_field_baseline, apply_spot_wave_baseline

ACTIVE = ("queued", "processing")
FORECAST_JOB_KINDS = ("forecast", "profile_forecast")
FORECAST_JOB_TIMEOUT = timedelta(minutes=30)
FORECAST_JOB_MAX_ATTEMPTS = 3
MAX_PUBLIC_STALE = timedelta(hours=12)

logger = logging.getLogger(__name__)


def claimable_forecast_job(now: datetime):
    job = ForecastProcessingJob
    return and_(
        job.kind.in_(FORECAST_JOB_KINDS),
        job.spot_id.is_not(None),
        or_(
            job.status == "queued",
            and_(
                job.status == "processing",
                or_(job.started_at.is_(None), job.started_at <= now - FORECAST_JOB_TIMEOUT),
            ),
        ),
    )


def _lock_attempt(db, job_id, attempt: int):
    return db.scalar(
        select(ForecastProcessingJob)
        .where(
            ForecastProcessingJob.id == job_id,
            ForecastProcessingJob.status == "processing",
            ForecastProcessingJob.attempt_count == attempt,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _mark_superseded(
    job,
    *,
    reason: str,
    phase: str,
    expected_context: str | None = None,
    current_context: str | None = None,
) -> None:
    job.status = "superseded"
    job.finished_at = datetime.now(timezone.utc)
    job.diagnostics = {
        "reason": reason,
        "phase": phase,
        **(
            {"expected_weather_serving_context": expected_context}
            if expected_context is not None
            else {}
        ),
        **(
            {"current_weather_serving_context": current_context}
            if current_context is not None
            else {}
        ),
    }
    logger.warning(
        "weather_forecast_publisher_superseded",
        extra={
            "weather_event": "weather_forecast_publisher_superseded",
            "weather_reason_code": reason,
            "weather_phase": phase,
            "weather_job_id": str(job.id),
            "weather_spot_id": str(job.spot_id),
            "weather_expected_context_hash": expected_context,
            "weather_current_context_hash": current_context,
        },
    )


def job_key(spot_id, *, profile: bool, reason: str, coordinates_hash: str = "unknown", bucket: str | None = None) -> str:
    stable = bucket or datetime.now(timezone.utc).strftime("%Y%m%d%H")
    return hashlib.sha256(
        f"forecast:{spot_id}:{coordinates_hash}:{profile}:{reason}:"
        f"{WEATHER_CONTRACT_VERSION}:{FORECAST_PRODUCT_VERSION}:{stable}".encode()
    ).hexdigest()


def enqueue(
    db, spot_id, *, requested_by=None, rebuild_profile=False, reason="automatic"
):
    spot = db.scalar(
        select(Spot)
        .where(Spot.id == spot_id)
        .options(load_only(Spot.id, Spot.location), noload(Spot.weather_profile))
    )
    coordinates_hash = "missing"
    if spot is not None:
        from geoalchemy2.shape import to_shape
        point = to_shape(spot.location)
        coordinates_hash = hashlib.sha256(f"{point.y:.6f},{point.x:.6f}".encode()).hexdigest()[:16]
    key = job_key(spot_id, profile=rebuild_profile, reason=reason, coordinates_hash=coordinates_hash)
    current = db.scalar(
        select(ForecastProcessingJob).where(
            ForecastProcessingJob.idempotency_key == key
        )
    )
    if current:
        if current.status == "failed" and current.attempt_count < FORECAST_JOB_MAX_ATTEMPTS:
            current.status = "queued"
            current.error = None
            current.progress = 0
            current.started_at = None
            current.finished_at = None
            db.commit()
            db.refresh(current)
        return current
    active = db.scalar(
        select(ForecastProcessingJob)
        .where(
            ForecastProcessingJob.spot_id == spot_id,
            ForecastProcessingJob.kind.in_(FORECAST_JOB_KINDS),
            ForecastProcessingJob.status.in_(ACTIVE),
        )
        .order_by(ForecastProcessingJob.created_at.desc())
    )
    if active:
        return active
    job = ForecastProcessingJob(
        spot_id=spot_id,
        kind="profile_forecast" if rebuild_profile else "forecast",
        status="queued",
        idempotency_key=key,
        requested_by=requested_by,
        options={"rebuild_profile": rebuild_profile, "reason": reason},
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


def snapshot_quality_level(correction: dict | None) -> str:
    """Map a produced-series correction summary to a VALID snapshot quality tier.

    ``quality_level`` is the pipeline tier constrained by the database
    (baseline/automatic/calibrated/reviewed); it must never be the correction
    status. An effective automatic local correction keeps the historical
    "automatic" tier, otherwise "baseline". The correction status and its
    provenance are stored separately in ``snapshot.internal['correction']``.
    """
    return "automatic" if (correction or {}).get("applied") else "baseline"


def _active_sector_versions(db, spot_id) -> list[int]:
    """Enabled forecast-sector versions effective for the spot (audit provenance)."""
    from app.models import SpotWeatherProfile, SpotWeatherSector
    from app.weather.profiles import is_forecast_sector

    profile = db.scalar(
        select(SpotWeatherProfile).where(SpotWeatherProfile.spot_id == spot_id)
    )
    if profile is None:
        return []
    rows = db.scalars(
        select(SpotWeatherSector).where(
            SpotWeatherSector.profile_id == profile.id,
            SpotWeatherSector.enabled.is_(True),
        )
    ).all()
    return sorted({int(row.version) for row in rows if is_forecast_sector(row)})


def _landing_runs(db, spot_id, payload) -> dict | None:
    """The landing rule's good hours for this snapshot (None when it cannot run).

    Stored with the snapshot so the landing rows never read hourly series from
    the database; a failure here must not block the forecast itself.
    """
    from app.recommendations.landing import landing_document
    from app.recommendations.service import _spot_coords
    from app.scoring.context import spot_editorial
    from app.scoring.params import get_params

    try:
        spot = db.scalar(
            select(Spot)
            .where(Spot.id == spot_id)
            .options(
                load_only(
                    Spot.id, Spot.location, Spot.sports, Spot.editorial,
                    Spot.facing, Spot.season_inputs_md5,
                ),
                noload(Spot.weather_profile),
                noload(Spot.content_sources),
            )
        )
        if spot is None:
            return None
        sports = list(dict.fromkeys(spot.sports or []))
        params = {}
        for sport in sports:
            try:
                params[sport] = get_params(sport, db)
            except KeyError:
                continue
        return landing_document(
            payload.get("days") or [],
            coords=_spot_coords(spot),
            editorial=spot_editorial(spot),
            sports=sports,
            params_by_sport=params,
            inputs_md5=spot.season_inputs_md5,
        )
    except Exception:
        logger.exception("landing runs failed for spot %s", spot_id)
        return None


def run_job(db, job_id, *, client=None, cache=None, field_storage=None):
    started_at = datetime.now(timezone.utc)
    job = db.scalar(
        select(ForecastProcessingJob)
        .where(ForecastProcessingJob.id == job_id, claimable_forecast_job(started_at))
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    )
    if job is None:
        return None
    if job.attempt_count >= FORECAST_JOB_MAX_ATTEMPTS:
        job.status = "failed"
        job.finished_at = started_at
        job.error = "Forecast job retry limit reached"
        db.commit()
        return job
    job.status = "processing"
    job.started_at = started_at
    job.finished_at = None
    job.error = None
    job.attempt_count += 1
    attempt = job.attempt_count
    job.progress = 5
    db.commit()
    try:
        spot = db.scalar(
            select(Spot)
            .where(Spot.id == job.spot_id)
            .options(
                load_only(Spot.id, Spot.location, Spot.status),
                noload(Spot.weather_profile),
            )
        )
        if not spot:
            raise LookupError("spot not found")
        target_spot_id = spot.id
        target_spot_is_public = spot.status == "published"
        profile = ensure_profile(
            db,
            spot,
            force=bool(job.options.get("rebuild_profile")),
            allow_remote_rasters=False,
        )
        job = _lock_attempt(db, job_id, attempt)
        if job is None:
            db.rollback()
            return None
        job.progress = 30
        db.commit()
        context_before = serving_context_hash(db, target_spot_id)
        # Stable migration source. Direct adapters run in shadow until their
        # run completeness gates pass; a failed shadow source never reaches here.
        cache_backend = cache or default_cache()
        payload = legacy.get_forecast_series(
            target_spot_id,
            10,
            db=db,
            client=client or default_client(),
            cache=cache_backend,
        )
        settings = get_settings()
        field_result = apply_spot_field_baseline(
            db,
            spot=spot,
            payload=payload,
            settings=settings,
            storage=field_storage,
        )
        payload = field_result.payload
        wave_result = apply_spot_wave_baseline(
            db,
            spot=spot,
            payload=payload,
            settings=settings,
            storage=field_storage,
        )
        payload = wave_result.payload
        payload_internal = dict(payload.get("internal") or {})
        payload_internal["wave_field"] = wave_result.diagnostics
        payload["internal"] = payload_internal
        context_after_generation = serving_context_hash(db, target_spot_id)
        if context_after_generation != context_before:
            job = _lock_attempt(db, job_id, attempt)
            if job is None:
                db.rollback()
                return None
            _mark_superseded(
                job,
                reason="weather_serving_context_changed",
                phase="after_generation",
                expected_context=context_before,
                current_context=context_after_generation,
            )
            db.commit()
            return job
        internal_weather = dict(payload.pop("internal", {}))
        payload["model"] = "surfwinddata"
        payload["models"] = []
        payload = ForecastSeriesRead.model_validate(payload).model_dump(mode="json")
        generated = datetime.now(timezone.utc)
        # ``quality_level`` is the pipeline tier (baseline/automatic/calibrated/
        # reviewed) and must never encode whether a value was changed. Keep its
        # historical meaning ("automatic" = the automatic correction pipeline was
        # in effect, else "baseline") and record the correction STATUS + its
        # provenance separately, so "corrected" is never written as a quality.
        correction = payload.get("correction") or {}
        quality = snapshot_quality_level(correction)
        correction_provenance = {
            "applied": bool(correction.get("applied")),
            "confidence": correction.get("confidence", "ok"),
            "consensus_version": CONSENSUS_VERSION,
            "physics_version": PHYSICS_VERSION,
            "geo_profile_id": str(profile.id),
            "active_sector_versions": _active_sector_versions(db, target_spot_id),
            "weather_serving_context": context_before,
        }
        landing = _landing_runs(db, target_spot_id, payload)
        if landing is not None:
            internal_weather["landing"] = landing
        snapshot = ForecastSnapshot(
            spot_id=target_spot_id,
            generated_at=generated,
            valid_until=generated + timedelta(hours=3),
            consensus_version=CONSENSUS_VERSION,
            physics_version=PHYSICS_VERSION,
            geo_profile_id=profile.id,
            quality_level=quality,
            fallback_status=(
                "field_primary_open_meteo_aux"
                if field_result.applied
                else "open_meteo_transition"
            ),
            payload=payload,
            internal={
                "source": "weather-field" if field_result.applied else "open-meteo",
                "weather_field": field_result.diagnostics,
                "geo_profile_status": profile.status,
                "geo_profile_quality": profile.quality,
                "weather_serving_context": context_before,
                "correction": correction_provenance,
                **internal_weather,
            },
            attributions=public_attributions(
                {"open-meteo", "dwd-icon"} if field_result.applied else {"open-meteo"}
            ),
            active=False,
        )
        db.add(snapshot)
        db.flush()
        # Serialize the final comparison and promotion against activation.  If
        # activation wins first, its new hash rejects this snapshot.  If this
        # lock wins first, activation waits and then invalidates this snapshot.
        db.scalar(select(Spot).where(Spot.id == target_spot_id).with_for_update())
        current_context = serving_context_hash(
            db, target_spot_id, lock_profile=True
        )
        # A recovered job has a new attempt number. An older worker must not
        # publish its snapshot or overwrite the replacement worker's state.
        job = _lock_attempt(db, job_id, attempt)
        if job is None:
            db.rollback()
            return None
        if current_context != context_before:
            db.delete(snapshot)
            _mark_superseded(
                job,
                reason="weather_serving_context_changed",
                phase="before_promotion",
                expected_context=context_before,
                current_context=current_context,
            )
            db.commit()
            return job
        newer = db.scalar(select(ForecastSnapshot).where(
            ForecastSnapshot.spot_id == target_spot_id,
            ForecastSnapshot.active.is_(True),
            ForecastSnapshot.generated_at > generated,
        ).with_for_update())
        if newer is not None:
            _mark_superseded(
                job,
                reason="newer_snapshot_available",
                phase="before_promotion",
                expected_context=context_before,
                current_context=current_context,
            )
            db.commit()
            return job
        db.execute(
            update(ForecastSnapshot)
            .where(
                ForecastSnapshot.spot_id == target_spot_id,
                ForecastSnapshot.active.is_(True),
                ForecastSnapshot.id != snapshot.id,
            )
            .values(active=False)
        )
        snapshot.active = True
        job.progress = 100
        job.status = "succeeded"
        job.finished_at = datetime.now(timezone.utc)
        job.diagnostics = {
            "snapshot_id": str(snapshot.id),
            "fallback_status": snapshot.fallback_status,
            "quality_level": quality,
            "correction": correction,
            "weather_serving_context": context_before,
            "weather_contract_version": WEATHER_CONTRACT_VERSION,
            "availability": payload.get("availability", {}),
            "horizons": internal_weather.get("horizons", {}),
            "marine_grid_distance_km": (internal_weather.get("marine") or {}).get("grid_distance_km"),
        }
        cached_public_payload = public_payload(snapshot)
        cached_spot_id = target_spot_id
        cached_spot_is_public = target_spot_is_public
        cached_valid_until = snapshot.valid_until
        cached_generation = public_weather_generation(
            cache_backend, target_spot_id
        )
        db.commit()
        # Publish only after the active snapshot transaction succeeds. The
        # cache helper fails open, so Redis cannot turn a successful DB publish
        # into a failed generation job.
        if cached_spot_is_public:
            set_public_forecast(
                cache_backend,
                cached_spot_id,
                cached_public_payload,
                valid_until=cached_valid_until,
                generation=cached_generation,
            )
            if bucket := os.environ.get("FORECAST_R2_BUCKET"):
                from app.forecast.r2_summary import publish_forecast, publish_summary

                try:
                    publish_summary(bucket, cached_public_payload, cached_spot_id, generated, cached_valid_until)
                except Exception:
                    logger.exception("R2 summary upload failed for spot %s", cached_spot_id)
                try:
                    # Exactly what GET /spots/{id}/forecast serves for this snapshot.
                    document = ForecastSeriesRead.model_validate(
                        cached_public_payload
                    ).model_dump(mode="json")
                    publish_forecast(bucket, document, cached_spot_id, generated, cached_valid_until)
                except Exception:
                    logger.exception("R2 forecast upload failed for spot %s", cached_spot_id)
        logger.info(
            "weather_forecast_publisher_succeeded",
            extra={
                "weather_event": "weather_forecast_publisher_succeeded",
                "weather_job_id": str(job.id),
                "weather_spot_id": str(target_spot_id),
                "weather_serving_context_hash": context_before,
                "weather_cache_generation": cached_generation,
            },
        )
        return job
    except Exception as exc:
        db.rollback()
        job = _lock_attempt(db, job_id, attempt)
        if job is None:
            return None
        job.status = "failed"
        job.finished_at = datetime.now(timezone.utc)
        job.error = str(exc)[:2000]
        db.commit()
        return job


def active_snapshot(db, spot_id, *, allow_stale=True):
    cutoff = datetime.now(timezone.utc)
    if allow_stale:
        cutoff -= MAX_PUBLIC_STALE
    return db.scalar(
        select(ForecastSnapshot)
        .options(load_only(
            ForecastSnapshot.payload, ForecastSnapshot.generated_at,
            ForecastSnapshot.valid_until, ForecastSnapshot.attributions,
        ))
        .where(
            ForecastSnapshot.spot_id == spot_id,
            ForecastSnapshot.active.is_(True),
            ForecastSnapshot.valid_until >= cutoff,
        )
        .order_by(ForecastSnapshot.generated_at.desc())
        .limit(1)
    )


def public_payload(snapshot):
    data = dict(snapshot.payload)
    data["model"] = "surfwinddata"
    data["models"] = []
    data["product"] = "Surfwinddata Forecast"
    data["updated_at"] = snapshot.generated_at.isoformat()
    data["valid_until"] = snapshot.valid_until.isoformat()
    data["confidence_note"] = "Berechneter Forecast mit modellabhängiger Unsicherheit."
    data["attributions"] = snapshot.attributions
    data["stale"] = snapshot.valid_until <= datetime.now(timezone.utc)
    if data["stale"]:
        data["availability"] = {
            key: "available_stale" if value == "available" else value
            for key, value in (data.get("availability") or {}).items()
        }
    return data
