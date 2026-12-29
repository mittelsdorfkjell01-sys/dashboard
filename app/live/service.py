"""Calculated current conditions and 10-day forecast assembly.

The cached fetch always pulls the full 10-day horizon once, so the live and the
forecast endpoints share a single cache entry per (model-set, location). The
forecast is then capped/sliced to the requested number of days.

Sprint 18 (Phase 1): the forecast fetches several independent models in **one**
request (:func:`app.live.models.consensus_models`) and reports the **consensus**
(median across models) as the headline value plus a **spread band** (min/max
across models) as honest, data-driven uncertainty. Per-day confidence is derived
from that model disagreement (:func:`app.live.consensus.confidence_from_spread`),
replacing the old calendar rule; the calendar rule remains only as a graceful
fallback when a day has fewer than two models with data, so no spot falls out.
"""

from __future__ import annotations

from datetime import datetime, timezone
import math
import time
import uuid
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session, load_only, selectinload

from app.config import get_settings
from app.live.cache import Cache, cache_key, default_cache, record_provider_fetch
from app.live.client import MAX_FORECAST_DAYS, OpenMeteoClient, default_client
from app.live.live_wind import (
    build_live_wind_baseline,
)
from app.live.consensus import (
    CONFIDENCE_HIGH,
    CONFIDENCE_LOW,
    CONFIDENCE_MEDIUM,
    confidence_from_spread,
)
from app.live.models import consensus_models, select_model
from app.models import (
    Region,
    Spot,
    SpotWeatherProfile,
    SpotWeatherSector,
    WeatherObservation,
    WeatherStation,
)
from app.weather.consensus import WindMember, calculate_wind_consensus
from app.weather.units import WindSpeedUnit, convert_wind_speed
from app.weather.catalog import family_for
from app.weather.physics import apply_local_physics, correction_summary
from app.weather.physics.blend import family_blend
from app.weather.physics.coast import coastal_class
from app.weather.vectors import uv_to_wind, wind_to_uv
from app.weather.profiles import resolve_weather_profile
from app.weather.verification import lead_bucket, load_calibrations, store_forecast_samples
from app.weather.shadow import physics_shadow
from app.live.weather_contract import (
    Availability, FORECAST_PRODUCT_VERSION, MODEL_NOWCAST_STALE_SECONDS,
    WEATHER_CONTRACT_VERSION,
    WMO_MAPPING_VERSION, age_seconds, distance_km, is_stale,
    marine_classification, provider_axis_utc, provider_time_utc, provider_timezone, valid_number,
    weather_condition,
)


class InvalidSpotCoordinates(ValueError):
    pass


def confidence_for_day(day_index: int) -> str:
    """0-based day index -> confidence tier (days 1-3 / 4-5 / 6-7).

    The old calendar heuristic, kept only as the graceful fallback for days with
    fewer than two models reporting (see :func:`_day_confidence`).
    """
    if day_index <= 2:
        return CONFIDENCE_HIGH
    if day_index <= 4:
        return CONFIDENCE_MEDIUM
    return CONFIDENCE_LOW


def _configured_globals() -> list[str] | None:
    raw = get_settings().live_consensus_models
    if not raw:
        return None
    parsed = [m.strip() for m in raw.split(",") if m.strip()]
    return parsed or None


def _spot_coords(spot: Spot) -> tuple[float, float]:
    from geoalchemy2.shape import to_shape

    point = to_shape(spot.location)
    lat, lon = float(point.y), float(point.x)
    if not math.isfinite(lat) or not math.isfinite(lon) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
        raise InvalidSpotCoordinates(f"spot {spot.id} has invalid coordinates")
    return lat, lon  # (lat, lon)


def _load_spot(db: Session, spot_id) -> Spot:
    # Pure unit-test doubles expose only ``get``. Real sessions fetch exactly the
    # weather fields instead of transferring the editorial/image JSON columns.
    if not hasattr(db, "scalar"):
        spot = db.get(Spot, spot_id)
    else:
        spot = db.scalar(
            select(Spot)
            .where(Spot.id == spot_id)
            .options(
                load_only(
                    Spot.id,
                    Spot.region_id,
                    Spot.location,
                    Spot.model_pref,
                    Spot.water_type,
                ),
                selectinload(Spot.region).load_only(Region.slug),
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
    if spot is None:
        raise LookupError(f"unknown spot {spot_id}")
    return spot


def _forecast_sample_issued_at(forecast: dict) -> datetime:
    """Bounded stable identity for one verification capture interval.

    Open-Meteo does not expose a reliable run timestamp for every selected
    model.  Using each 45-minute cache refresh as a new run heavily duplicates
    the same model cycle, so captures are deliberately quantised (six hours by
    default).  The database uniqueness key then keeps one sample per model,
    valid time and interval.
    """
    captured = _parse_provider_time(
        forecast.get("_cache_captured_at")
    ) or datetime.now(timezone.utc)
    interval = get_settings().weather_forecast_sample_interval_hours
    bucket_hour = captured.hour - captured.hour % interval
    return captured.replace(hour=bucket_hour, minute=0, second=0, microsecond=0)


def _store_forecast_samples_once(
    db,
    spot_id,
    forecast: dict,
    models: list[str],
    issued_at: datetime,
    cache: Cache,
) -> int:
    """Run verification persistence once for each provider-cache capture."""
    marker = (
        f"weather:{WEATHER_CONTRACT_VERSION}:forecast-samples:"
        f"{spot_id}:{issued_at.isoformat()}"
    )
    try:
        if cache.get(marker) is not None:
            return 0
    except Exception:
        pass
    stored = store_forecast_samples(db, spot_id, forecast, models, issued_at)
    try:
        cache.set(
            marker,
            {"complete": True, "stored": stored},
            get_settings().weather_forecast_cache_ttl,
        )
    except Exception:
        pass
    return stored


def _model_set(lat: float, lon: float, pref: str | None) -> tuple[str, list[str]]:
    """Return ``(primary_model, model_set)`` for a location.

    ``primary_model`` is the home/high-res pick (and the back-compat ``model``
    label); ``model_set`` is what we actually fetch for the consensus.
    """
    primary = select_model(lat, lon, pref)
    models = consensus_models(lat, lon, pref, globals_=_configured_globals())
    return primary, models


# --- cached fetches --------------------------------------------------------

_PROVIDER_LOCK_TTL_SECONDS = 20
_PROVIDER_LOCK_WAIT_SECONDS = 1.0


def _cached_provider_payload(
    key: str,
    *,
    cache: Cache,
    ttl: int,
    fetch,
) -> dict:
    """Fetch one provider payload with bounded cross-request single-flight."""
    hit = cache.get(key)
    if hit is not None:
        return hit

    token = uuid.uuid4().hex
    lock_key = f"lock:provider:{key}"
    acquire = getattr(cache, "acquire_lock", None)
    acquired = bool(acquire and acquire(lock_key, token, _PROVIDER_LOCK_TTL_SECONDS))

    def fetch_fresh() -> dict:
        started = time.perf_counter()
        try:
            value = fetch()
        except Exception:
            record_provider_fetch(
                key,
                elapsed_seconds=time.perf_counter() - started,
                success=False,
            )
            raise
        record_provider_fetch(
            key,
            elapsed_seconds=time.perf_counter() - started,
            success=True,
        )
        return value

    if acquired:
        try:
            # Another request may have populated the value between our first
            # miss and lock acquisition.
            hit = cache.get(key)
            if hit is not None:
                return hit
            data = fetch_fresh()
            data = {
                **data,
                "_cache_captured_at": datetime.now(timezone.utc).isoformat(),
            }
            cache.set(key, data, ttl)
            return data
        finally:
            cache.release_lock(lock_key, token)

    # The lock holder normally finishes quickly. Wait briefly for its value;
    # provider availability still wins after the bounded wait expires.
    deadline = time.monotonic() + _PROVIDER_LOCK_WAIT_SECONDS
    while time.monotonic() < deadline:
        time.sleep(0.025)
        hit = cache.get(key)
        if hit is not None:
            return hit
    data = fetch_fresh()
    data = {**data, "_cache_captured_at": datetime.now(timezone.utc).isoformat()}
    cache.set(key, data, ttl)
    return data

def _cached_forecast(
    lat: float,
    lon: float,
    cache_model: str,
    models_csv: str,
    *,
    client: OpenMeteoClient,
    cache: Cache,
) -> dict:
    # `forecast_multi` namespaces the multi-model payload away from any legacy
    # single-model `forecast` entries. One request covers every model in the set.
    key = cache_key(models_csv, lat, lon, f"forecast_multi_{MAX_FORECAST_DAYS}d_v2")
    return _cached_provider_payload(
        key,
        cache=cache,
        ttl=get_settings().weather_forecast_cache_ttl,
        fetch=lambda: client.fetch_forecast(
            lat, lon, models_csv, MAX_FORECAST_DAYS
        ),
    )


def _cached_nowcast(lat, lon, models_csv, *, client, cache) -> dict:
    key = cache_key(models_csv, lat, lon, "atmosphere_nowcast_v1")
    fetch = getattr(client, "fetch_nowcast", None)
    return _cached_provider_payload(
        key,
        cache=cache,
        ttl=get_settings().weather_nowcast_cache_ttl,
        fetch=(
            (lambda: fetch(lat, lon, models_csv))
            if fetch
            else (lambda: client.fetch_forecast(lat, lon, models_csv, 1))
        ),
    )


def cached_marine(
    lat: float, lon: float, *, client: OpenMeteoClient, cache: Cache, current_only: bool = False
) -> dict:
    # Marine model is independent of the atmospheric model -> fixed key segment.
    # v3 adds sea_level_height_msl. The tide endpoint shares this payload with
    # the wave forecast, so the UI can reuse one provider response for both.
    key = cache_key("marine", lat, lon, "marine_current_v3" if current_only else "marine_forecast_v3")
    fetch = getattr(client, "fetch_current_marine", None) if current_only else None
    ttl = get_settings().weather_marine_current_cache_ttl if current_only else get_settings().weather_forecast_cache_ttl
    return _cached_provider_payload(
        key,
        cache=cache,
        ttl=ttl,
        fetch=(
            (lambda: fetch(lat, lon))
            if fetch
            else (lambda: client.fetch_marine(lat, lon, MAX_FORECAST_DAYS))
        ),
    )


def marine_for_spot(spot, lat: float, lon: float, *, client, cache, current_only=False):
    eligibility = marine_classification(spot)
    diagnostics = {"status": eligibility.value, "requested_coordinate": {"latitude": lat, "longitude": lon}}
    if eligibility is not Availability.AVAILABLE:
        return {}, diagnostics
    try:
        marine = cached_marine(lat, lon, client=client, cache=cache, current_only=current_only)
    except Exception as exc:
        diagnostics.update(status=Availability.UNAVAILABLE_PROVIDER.value, error_class=type(exc).__name__)
        return {}, diagnostics
    used_lat, used_lon = valid_number(marine.get("latitude")), valid_number(marine.get("longitude"))
    if used_lat is not None and used_lon is not None:
        grid_distance = distance_km(lat, lon, used_lat, used_lon)
        diagnostics.update(used_coordinate={"latitude": used_lat, "longitude": used_lon}, grid_distance_km=round(grid_distance, 3))
        if grid_distance > get_settings().weather_marine_grid_max_km:
            diagnostics["status"] = Availability.UNAVAILABLE_OUT_OF_RANGE.value
            return {}, diagnostics
    diagnostics["status"] = Availability.AVAILABLE.value
    return marine, diagnostics


# --- multi-model field access ----------------------------------------------

def _field(block: dict, var: str, mid: str, multi: bool):
    """One model's value for ``var`` from a forecast block (hourly or current).

    Multi-model responses suffix the key (``wind_speed_10m_icon_eu``); a single
    model uses the bare key.
    """
    return block.get(f"{var}_{mid}" if multi else var)


def _column(block: dict, var: str, mid: str, multi: bool) -> list:
    v = _field(block, var, mid, multi)
    return v if isinstance(v, list) else []


def _hour_index(times: list, now_iso: str | None) -> int:
    """Index of the current hour on an hourly time axis (else the first hour)."""
    if now_iso and times:
        hour = now_iso[:13]  # 'YYYY-MM-DDTHH'
        for i, t in enumerate(times):
            if isinstance(t, str) and t[:13] == hour:
                return i
    return 0


def _hour_at(block: dict, var: str, mid: str, multi: bool, idx: int):
    col = _column(block, var, mid, multi)
    return col[idx] if 0 <= idx < len(col) else None


def _number(value) -> float | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return float(value)
    return None


def _wind_consensus_at(hourly: dict, models: list[str], idx: int, lead_hours: float, profile=None, calibrations=None):
    multi = len(models) > 1
    members: list[WindMember] = []
    for model in models:
        speed = _number(_hour_at(hourly, "wind_speed_10m", model, multi, idx))
        direction = _number(_hour_at(hourly, "wind_direction_10m", model, multi, idx))
        gust = _number(_hour_at(hourly, "wind_gusts_10m", model, multi, idx))
        if speed is not None and direction is not None:
            calibration = (calibrations or {}).get((model, lead_bucket(lead_hours)))
            if calibration is not None:
                speed = max(0.0, speed - calibration.bias_ms)
            blend = family_blend(family_for(model), get_settings().wind_sector_blend)
            corrected = apply_local_physics(speed, direction, profile, blend=blend)
            gust_factor = corrected.speed_ms / speed if speed > 0 else 1.0
            members.append(WindMember(model, corrected.speed_ms, corrected.direction_deg, gust * gust_factor if gust is not None else None))
    multipliers = {
        model: row.weight_multiplier
        for (model, bucket), row in (calibrations or {}).items()
        if bucket == lead_bucket(lead_hours)
    }
    return calculate_wind_consensus(members, lead_hours, multipliers=multipliers)


def _knots(value_ms: float | None) -> float | None:
    if value_ms is None or not math.isfinite(value_ms) or value_ms < 0:
        return None
    return round(convert_wind_speed(value_ms, WindSpeedUnit.METRES_PER_SECOND, WindSpeedUnit.KNOTS), 1)


def _wind_uv(consensus) -> tuple[float | None, float | None]:
    """Eastward/northward components (m/s) of the consensus wind vector, or
    ``(None, None)`` when the consensus has no direction (calm) — mirroring the
    exported ``dir``. The consensus speed/direction already come from a
    vector-space mean, so these are that mean's true components and are exactly
    consistent with the exported ``wind_ms``/``dir`` (no re-derivation for a
    field consumer)."""
    if consensus is None or consensus.direction_deg is None:
        return None, None
    u, v = wind_to_uv(consensus.speed_ms, consensus.direction_deg)
    return round(u, 3), round(v, 3)


def _parse_provider_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except ValueError:
        return None


def _current_consensus(forecast: dict, models: list[str], profile=None):
    """Prefer native 15-minute data; otherwise interpolate hourly vectors."""
    current_time = (forecast.get("current") or {}).get("time")
    target = _parse_provider_time(current_time)
    minutely = forecast.get("minutely_15") or {}
    minutely_times = minutely.get("time") or []
    if target and minutely_times:
        parsed = [_parse_provider_time(value) for value in minutely_times]
        candidates = [(abs((value - target).total_seconds()), i) for i, value in enumerate(parsed) if value]
        if candidates:
            idx = min(candidates)[1]
            return _wind_consensus_at(minutely, models, idx, 0.0, profile), "15min", minutely_times[idx]

    hourly = forecast.get("hourly") or {}
    times = hourly.get("time") or []
    if not target or not times:
        idx = _hour_index(times, current_time)
        return _wind_consensus_at(hourly, models, idx, 0.0, profile), "hourly", times[idx] if times else current_time
    parsed = [_parse_provider_time(value) for value in times]
    right = next((i for i, value in enumerate(parsed) if value and value >= target), len(times) - 1)
    left = max(0, right - 1)
    if left == right or not parsed[left] or not parsed[right]:
        return _wind_consensus_at(hourly, models, right, 0.0, profile), "hourly", current_time
    span = (parsed[right] - parsed[left]).total_seconds()
    ratio = 0.0 if span <= 0 else (target - parsed[left]).total_seconds() / span
    multi = len(models) > 1
    members: list[WindMember] = []
    for model in models:
        s0 = _number(_hour_at(hourly, "wind_speed_10m", model, multi, left))
        s1 = _number(_hour_at(hourly, "wind_speed_10m", model, multi, right))
        d0 = _number(_hour_at(hourly, "wind_direction_10m", model, multi, left))
        d1 = _number(_hour_at(hourly, "wind_direction_10m", model, multi, right))
        if None in (s0, s1, d0, d1):
            continue
        u0, v0 = wind_to_uv(s0, d0)
        u1, v1 = wind_to_uv(s1, d1)
        speed, direction = uv_to_wind(u0 + (u1 - u0) * ratio, v0 + (v1 - v0) * ratio)
        if direction is None:
            continue
        blend = family_blend(family_for(model), get_settings().wind_sector_blend)
        corrected = apply_local_physics(speed, direction, profile, blend=blend)
        gusts = [_number(_hour_at(hourly, "wind_gusts_10m", model, multi, index)) for index in {left, right}]
        gust = max((value for value in gusts if value is not None), default=None)
        factor = corrected.speed_ms / speed if speed > 0 else 1.0
        members.append(WindMember(model, corrected.speed_ms, corrected.direction_deg, gust * factor if gust is not None else None))
    return calculate_wind_consensus(members, 0.0), "hourly", current_time


# --- public service entry points -------------------------------------------

def get_live_conditions(
    spot_id,
    *,
    db: Session,
    client: OpenMeteoClient | None = None,
    cache: Cache | None = None,
) -> dict:
    """Current conditions for a spot, from cache or a fresh fetch.

    Wind/gust are the **consensus** (median across models) with a ``wind_spread``
    / ``gust_spread`` band; direction and air come from the primary model. Never
    persisted to Postgres.
    """
    spot = _load_spot(db, spot_id)
    result = get_live_conditions_for_spot(spot, client=client, cache=cache)
    # P0.1: the station measurement is a SEPARATE product. It never rewrites the
    # model nowcast (`current`) or its `sources["wind"]` provenance — it is
    # carried alongside and warmed into its own cache layer so a later cache hit
    # can attach it without a database round-trip.
    result["measurement"] = _latest_measurement(
        db,
        spot.id,
        cache=cache,
        wind_direction_deg=(result.get("current") or {}).get("dir"),
    )
    result["live_wind"] = public_live_wind_analysis(
        db,
        spot.id,
        result.get("live_wind"),
        cache=cache,
        model_ids=tuple(result.get("models") or ()),
    )
    return result


def _latest_measurement(
    db,
    spot_id,
    *,
    cache: Cache | None = None,
    wind_direction_deg: float | None = None,
) -> dict | None:
    """Return an actual station observation separately from the model nowcast.

    When a cache is supplied the computed reading is warmed into the dedicated
    measurement layer (P0.1) so subsequent cache hits attach it DB-free.
    """
    if not hasattr(db, "scalar"):
        return None
    return public_station_measurements(
        db,
        [spot_id],
        cache=cache,
        wind_directions={spot_id: wind_direction_deg},
    ).get(spot_id)


def _measurement_payload(*, station, observation, selected, now: datetime) -> dict:
    observed = observation.observed_at.astimezone(timezone.utc)
    age = max(0, int((now - observed).total_seconds()))
    return {
        "observation_type": "measurement", "station_id": str(station.id),
        "provider": station.provider, "provider_station_id": station.provider_station_id,
        "observed_at": observed.isoformat(), "age_seconds": age,
        "distance_km": selected.distance_km, "wind_speed_ms": observation.wind_speed_ms,
        "wind_gust_ms": observation.wind_gust_ms, "wind_direction_from_deg": observation.wind_direction_deg,
        "quality": observation.quality,
        "station_name": station.name, "stale": False,
        "provenance": {
            "source_type": "measurement", "observation_type": "measurement",
            "source": "station", "provider": station.provider.upper(),
            "observation_at": observed, "valid_at": observed,
            "captured_at": (
                getattr(observation, "received_at", None)
                or observation.fetched_at
                or observation.created_at
            ),
            "model_run_quality": "unknown", "age_seconds": age,
            "stale": False, "availability": "available", "quality_tier": "quality_checked_station",
            "attribution": [{
                "provider": station.provider,
                "license": getattr(station, "license", None),
                **(getattr(station, "provenance", None) or {}),
            }],
            "spot_timezone": "UTC", "requested_coordinate": {"latitude": station.latitude, "longitude": station.longitude},
            "grid_distance_km": selected.distance_km, "uncertainty": "limited", "data_issues": observation.data_issues or [],
        },
    }


def public_station_measurements(
    db,
    spot_ids,
    *,
    cache: Cache | None = None,
    wind_directions: dict | None = None,
) -> dict:
    """Load separate station measurements for many spots in set-based queries."""
    if not hasattr(db, "scalar"):
        return {}
    from app.weather.station_selection import select_stations_for_spots

    ordered_ids = list(dict.fromkeys(spot_ids))
    if not ordered_ids:
        return {}
    now = datetime.now(timezone.utc)
    selections = select_stations_for_spots(
        db,
        ordered_ids,
        now=now,
        wind_directions=wind_directions,
        purpose="measurement",
    )
    selected_by_spot = {
        spot_id: selection.selected
        for spot_id, selection in selections.items()
        if selection.selected is not None
        and selection.selected.station_id is not None
        and selection.selected.observed_at is not None
    }
    station_ids = {
        uuid.UUID(selected.station_id) for selected in selected_by_spot.values()
    }
    stations = {
        station.id: station
        for station in db.scalars(
            select(WeatherStation).where(WeatherStation.id.in_(station_ids))
        ).all()
    } if station_ids else {}
    observed_times = {
        datetime.fromisoformat(selected.observed_at)
        for selected in selected_by_spot.values()
    }
    observations = {
        (observation.station_id, observation.observed_at): observation
        for observation in db.scalars(
            select(WeatherObservation).where(
                WeatherObservation.station_id.in_(station_ids),
                WeatherObservation.observed_at.in_(observed_times),
            )
        ).all()
    } if station_ids and observed_times else {}

    results: dict = {}
    for spot_id in ordered_ids:
        selected = selected_by_spot.get(spot_id)
        if selected is None:
            results[spot_id] = None
            continue
        station_id = uuid.UUID(selected.station_id)
        observed_at = datetime.fromisoformat(selected.observed_at)
        station = stations.get(station_id)
        observation = observations.get((station_id, observed_at))
        if station is None or observation is None:
            results[spot_id] = None
            continue
        result = _measurement_payload(
            station=station,
            observation=observation,
            selected=selected,
            now=now,
        )
        results[spot_id] = result
        if cache is not None:
            from app.live.public_cache import set_public_measurement

            set_public_measurement(cache, spot_id, result)
    return results


def public_station_measurement(
    db,
    spot_id,
    *,
    cache: Cache | None = None,
    wind_direction_deg: float | None = None,
) -> dict | None:
    """The separate station-measurement product for a spot (never part of current).

    Served from the dedicated measurement cache layer when warm, else computed.
    Both the single and batch live endpoints attach it at serve time so the
    measurement is present consistently and never pinned into the model-nowcast
    cache (which is what kept it order-independent).
    """
    return _latest_measurement(
        db,
        spot_id,
        cache=cache,
        wind_direction_deg=wind_direction_deg,
    )


def public_live_wind_analysis(
    db,
    spot_id,
    baseline: dict | None,
    *,
    cache: Cache | None = None,
    model_ids: tuple[str, ...] = (),
    weather_generation: str | None = None,
    input_generation: str | None = None,
) -> dict:
    """Attach only rollout- and quality-gated LiveWind to a public response."""
    if not isinstance(baseline, dict):
        from app.live.weather_contract import unavailable_live_wind

        return unavailable_live_wind("model_baseline_unavailable")
    settings = get_settings()
    if settings.live_wind_force_baseline or settings.live_wind_rollout_stage in {
        "shadow",
        "internal",
    }:
        return baseline
    spot = _load_spot(db, spot_id)
    cache = cache or default_cache()
    from app.live.live_wind import live_wind_context_id
    from app.live.public_cache import (
        PUBLIC_LIVE_WIND_LOCK_TTL,
        get_public_live_wind_analysis,
        public_live_wind_input_generation,
        public_live_wind_lock_key,
        public_weather_generation,
        set_public_live_wind_analysis,
    )

    working_baseline = dict(baseline)
    if model_ids:
        working_baseline["_model_ids"] = list(model_ids)
    gate_configuration = {
        "rollout_stage": settings.live_wind_rollout_stage,
        "enabled_regions": sorted(settings.live_wind_enabled_region_slugs),
        "require_verification_evidence": settings.live_wind_require_verification_evidence,
        "require_operational_health": settings.live_wind_require_operational_health,
        "candidate_version": settings.live_wind_candidate_version,
        "verification_context_hash": settings.live_wind_verification_context_hash,
        "verification_min_samples": settings.live_wind_verification_min_samples,
        "verification_min_days": settings.live_wind_verification_min_days,
        "verification_min_stations": settings.live_wind_verification_min_stations,
        "verification_min_uv_mae_drop_ms": settings.live_wind_verification_min_uv_mae_drop_ms,
        "verification_max_subgroup_regression_ms": settings.live_wind_verification_max_subgroup_regression_ms,
        "verification_subgroup_policy_version": settings.live_wind_verification_subgroup_policy_version,
        "minimum_station_count": settings.live_wind_min_station_count,
        "minimum_confidence": settings.live_wind_min_confidence,
        "maximum_conflict": settings.live_wind_max_conflict_index,
        "maximum_uncertainty_ms": settings.live_wind_max_uncertainty_ms,
        "maximum_correction_ms": settings.live_wind_max_correction_ms,
    }
    context_id = live_wind_context_id(
        spot,
        working_baseline,
        gate_configuration=gate_configuration,
    )
    weather_generation = weather_generation or public_weather_generation(cache, spot_id)
    input_generation = input_generation or public_live_wind_input_generation(cache, spot_id)
    cached = get_public_live_wind_analysis(
        cache,
        spot_id,
        context_id,
        weather_generation=weather_generation,
        input_generation=input_generation,
    )
    if cached is not None:
        return cached

    lock_token = uuid.uuid4().hex
    lock_key = public_live_wind_lock_key(
        spot_id,
        context_id,
        weather_generation=weather_generation,
        input_generation=input_generation,
    )
    acquire = getattr(cache, "acquire_lock", None)
    acquired = True if acquire is None else bool(
        acquire(lock_key, lock_token, PUBLIC_LIVE_WIND_LOCK_TTL)
    )
    if not acquired:
        cached = get_public_live_wind_analysis(
            cache,
            spot_id,
            context_id,
            weather_generation=weather_generation,
            input_generation=input_generation,
        )
        if cached is not None:
            return cached
        waiting = dict(baseline)
        waiting["fallback_reason"] = "analysis_in_progress"
        return waiting
    from app.weather.live_wind_rollout import public_live_wind
    try:
        result = public_live_wind(
            db,
            spot,
            baseline,
            model_ids=tuple(working_baseline.get("_model_ids") or ()),
            settings=settings,
            cache=cache,
            residual_context_id=context_id,
            input_generation=input_generation,
        )
        set_public_live_wind_analysis(
            cache,
            spot_id,
            context_id,
            result,
            weather_generation=weather_generation,
            input_generation=input_generation,
        )
        return result
    finally:
        release = getattr(cache, "release_lock", None)
        if release is not None:
            release(lock_key, lock_token)


def get_live_wind_baseline_for_spot(
    spot: Spot,
    *,
    client: OpenMeteoClient | None = None,
    cache: Cache | None = None,
) -> tuple[dict, tuple[str, ...]]:
    """Fetch only the model-nowcast input needed by the shadow worker.

    This deliberately skips marine/current-condition assembly and all station
    reads. It uses the exact same raw consensus and baseline builder as the
    public LiveWind scaffold.
    """
    client = client or default_client()
    cache = cache or default_cache()
    lat, lon = _spot_coords(spot)
    _, models = _model_set(lat, lon, spot.model_pref)
    forecast = _cached_nowcast(
        lat,
        lon,
        ",".join(models),
        client=client,
        cache=cache,
    )
    raw_consensus, _, calculated_time = _current_consensus(forecast, models, None)
    valid_at = provider_time_utc(
        (forecast.get("current") or {}).get("time"),
        provider_timezone(forecast),
    ) or provider_time_utc(calculated_time, provider_timezone(forecast))
    captured_at = _parse_provider_time(
        forecast.get("_cache_captured_at")
    ) or datetime.now(timezone.utc)
    baseline = build_live_wind_baseline(
        spot,
        raw_consensus,
        model_ids=models,
        valid_at=valid_at,
        captured_at=captured_at,
    )
    from app.live.public_cache import set_public_live_wind_baseline

    set_public_live_wind_baseline(
        cache,
        spot.id,
        baseline,
        model_ids=models,
    )
    return baseline, tuple(models)


def get_live_conditions_for_spot(
    spot: Spot,
    *,
    client: OpenMeteoClient | None = None,
    cache: Cache | None = None,
) -> dict:
    """Assemble live conditions for an already-loaded spot.

    Batch callers use this variant so database work stays in the request thread
    while the independent weather requests can run with bounded concurrency.
    """
    client = client or default_client()
    cache = cache or default_cache()
    lat, lon = _spot_coords(spot)
    profile = resolve_weather_profile(getattr(spot, "weather_profile", None))
    primary_model, models = _model_set(lat, lon, spot.model_pref)
    fc = _cached_nowcast(lat, lon, ",".join(models), client=client, cache=cache)
    mar, marine_diagnostics = marine_for_spot(spot, lat, lon, client=client, cache=cache, current_only=True)
    cur_f = fc.get("current") or {}
    cur_m = mar.get("current") or {}
    captured_at = _parse_provider_time(fc.get("_cache_captured_at")) or datetime.now(timezone.utc)
    marine_captured_at = _parse_provider_time(mar.get("_cache_captured_at")) if mar else None

    # Open-Meteo returns the `current` block UNSUFFIXED even for multi-model
    # requests (only `hourly` carries per-model suffixes), so read the
    # instantaneous values directly. The consensus spread band is taken from the
    # current hour of the multi-model hourly series.
    hourly = fc.get("hourly") or {}
    idx = _hour_index(hourly.get("time") or [], cur_f.get("time"))
    raw_consensus, _, _ = _current_consensus(fc, models, None)
    consensus, resolution, calculated_time = _current_consensus(fc, models, profile)
    calculated_instant = provider_time_utc(calculated_time, provider_timezone(fc))
    canonical_time = calculated_instant.isoformat() if calculated_instant else None
    atmosphere_valid_at = provider_time_utc(cur_f.get("time"), provider_timezone(fc)) or calculated_instant
    marine_valid_at = provider_time_utc(cur_m.get("time"), provider_timezone(mar)) if mar else None
    atmosphere_age = age_seconds(atmosphere_valid_at, now=captured_at)
    marine_age = age_seconds(marine_valid_at, now=datetime.now(timezone.utc))
    atmosphere_stale = is_stale(atmosphere_age, 0, threshold_seconds=MODEL_NOWCAST_STALE_SECONDS)
    marine_stale = is_stale(marine_age, 0, threshold_seconds=MODEL_NOWCAST_STALE_SECONDS * 2)
    live_wind = build_live_wind_baseline(
        spot,
        raw_consensus,
        model_ids=models,
        valid_at=atmosphere_valid_at,
        captured_at=captured_at,
    )
    from app.live.public_cache import set_public_live_wind_baseline

    set_public_live_wind_baseline(
        cache,
        spot.id,
        live_wind,
        model_ids=models,
    )
    previous = _wind_consensus_at(hourly, models, max(0, idx - 1), 0.0, profile)
    following = _wind_consensus_at(hourly, models, min(len(hourly.get("time") or []) - 1, idx + 1), 1.0, profile)
    trend = None
    if previous and following:
        change_ms = (following.speed_ms - previous.speed_ms) / 2.0
        threshold_ms = convert_wind_speed(1.25, WindSpeedUnit.KNOTS, WindSpeedUnit.METRES_PER_SECOND)
        trend = "steigend" if change_ms > threshold_ms else "fallend" if change_ms < -threshold_ms else "stabil"
    wind_band = None if consensus is None or consensus.member_count < 2 else {
        "median": _knots(consensus.speed_ms), "low": _knots(consensus.low_ms),
        "high": _knots(consensus.high_ms), "n": consensus.member_count,
    }
    gust_band = None
    local = apply_local_physics(0.0, consensus.direction_deg, profile) if consensus and consensus.direction_deg is not None else None
    coastal_normal = getattr(profile, "coastal_normal_deg", None) if profile else None
    return {
        "spot_id": spot.id,
        "model": primary_model,
        "models": models,
        "time": canonical_time,  # deprecated: valid time of the headline wind value
        "observation_type": "nowcast",
        "calculated": True,
        "resolution": resolution,
        "trend": trend,
        "quality_tier": local.quality_tier if local else "coordinates",
        "coastal_classification": local.coastal_classification if local else None,
        "coastal_normal_deg": coastal_normal,
        "availability": {"atmosphere": "available", "solar": "available", "marine": marine_diagnostics["status"]},
        "provenance": {
            "source_type": "model_nowcast", "observation_type": "nowcast",
            "source": "model", "provider": "Surfwinddata · Open-Meteo",
            "model": None, "model_family": None,
            "model_run": None, "model_run_at": None, "model_run_quality": "capture-time-only",
            "issued_at": None, "observation_at": None,
            "valid_at": atmosphere_valid_at,
            "captured_at": captured_at, "calculated_at": captured_at,
            "spot_timezone": provider_timezone(fc),
            "requested_coordinate": {"latitude": lat, "longitude": lon},
            "used_coordinate": marine_diagnostics.get("used_coordinate"),
            "grid_distance_km": marine_diagnostics.get("grid_distance_km"),
            "spatial_resolution_km": None, "temporal_resolution_minutes": 15,
            "age_seconds": atmosphere_age, "stale": atmosphere_stale,
            "availability": "available_stale" if atmosphere_stale else "available",
            "quality_tier": local.quality_tier if local else "coordinates",
            "attribution": [{"provider": "Open-Meteo", "text": "Modelldaten via Open-Meteo"}],
            "uncertainty": "determined" if wind_band else "not_determined",
            "data_issues": [] if atmosphere_valid_at else ["valid_at:unknown"],
        },
        "sources": {
            "wind": {
                "source_type": "model_nowcast", "observation_type": "nowcast", "source": "model",
                "provider": "Surfwinddata · Open-Meteo", "model_run_quality": "capture-time-only",
                "valid_at": atmosphere_valid_at, "captured_at": captured_at,
                "calculated_at": captured_at, "spot_timezone": provider_timezone(fc),
                "requested_coordinate": {"latitude": lat, "longitude": lon},
                "temporal_resolution_minutes": 15 if resolution == "15min" else 60,
                "age_seconds": atmosphere_age, "stale": atmosphere_stale,
                "availability": "available_stale" if atmosphere_stale else "available",
                "quality_tier": local.quality_tier if local else "coordinates",
                "uncertainty": "determined" if wind_band else "not_determined",
                "data_issues": [] if atmosphere_valid_at else ["valid_at:unknown"],
            },
            "air": {
                "source_type": "model_nowcast", "observation_type": "nowcast", "source": "model",
                "provider": "Open-Meteo", "model_run_quality": "capture-time-only",
                "valid_at": atmosphere_valid_at, "captured_at": captured_at,
                "spot_timezone": provider_timezone(fc),
                "requested_coordinate": {"latitude": lat, "longitude": lon},
                "temporal_resolution_minutes": 15 if resolution == "15min" else 60,
                "age_seconds": atmosphere_age, "stale": atmosphere_stale,
                "availability": "available_stale" if atmosphere_stale else "available",
                "quality_tier": "provider_point", "uncertainty": "not_determined",
                "data_issues": [] if atmosphere_valid_at else ["valid_at:unknown"],
            },
            "marine": {
                "source_type": "model_nowcast", "observation_type": "nowcast", "source": "model",
                "provider": "Open-Meteo Marine", "model_run_quality": "capture-time-only",
                "valid_at": marine_valid_at, "captured_at": marine_captured_at or captured_at,
                "spot_timezone": provider_timezone(mar) if mar else "UTC",
                "requested_coordinate": {"latitude": lat, "longitude": lon},
                "used_coordinate": marine_diagnostics.get("used_coordinate"),
                "grid_distance_km": marine_diagnostics.get("grid_distance_km"),
                "temporal_resolution_minutes": 60, "age_seconds": marine_age,
                "stale": marine_stale,
                "availability": "available_stale" if marine_stale and mar else marine_diagnostics["status"],
                "quality_tier": "provider_point", "uncertainty": "not_determined",
                "data_issues": [] if marine_valid_at or not mar else ["valid_at:unknown"],
            },
        },
        "measurement": None,
        # Separate analysis product: the model-only scaffold is enriched with
        # quality-checked residuals at serve time and never mutates ``current``.
        "live_wind": live_wind,
        "current": {
            "wind": _knots(consensus.speed_ms) if consensus else None,
            "gust": _knots(consensus.gust_ms) if consensus and consensus.gust_ms is not None and consensus.gust_ms >= consensus.speed_ms else None,
            "wind_ms": round(consensus.speed_ms, 3) if consensus else None,
            "gust_ms": round(consensus.gust_ms, 3) if consensus and consensus.gust_ms is not None and consensus.gust_ms >= consensus.speed_ms else None,
            "dir": round(consensus.direction_deg, 1) if consensus and consensus.direction_deg is not None else None,
            "wind_u_ms": _wind_uv(consensus)[0],
            "wind_v_ms": _wind_uv(consensus)[1],
            "air": valid_number(cur_f.get("temperature_2m"), minimum=-90, maximum=60),
            "sst": cur_m.get("sea_surface_temperature"),
            "swell": cur_m.get("swell_wave_height"),
            "period": cur_m.get("swell_wave_period"),
            "swell_dir": cur_m.get("swell_wave_direction"),
            "coastal_normal_deg": coastal_normal,
            "coastal_classification": coastal_class(consensus.direction_deg if consensus else None, coastal_normal),
            "wave_coastal_classification": coastal_class(cur_m.get("swell_wave_direction"), coastal_normal),
            "waves": {
                "total_wave": {
                    "significant_height_m": valid_number(cur_m.get("wave_height"), minimum=0, maximum=30),
                    "mean_period_s": valid_number(cur_m.get("wave_period"), minimum=0.5, maximum=35),
                    "mean_direction_from_deg": valid_number(cur_m.get("wave_direction"), minimum=0, maximum=359.999),
                    "source": "Open-Meteo Marine", "quality_tier": "provider_point",
                },
                "wind_sea": _wave_component(
                    cur_m.get("wind_wave_height"), cur_m.get("wind_wave_period"), cur_m.get("wind_wave_direction")
                ),
                "primary_swell": {
                    "significant_height_m": valid_number(cur_m.get("swell_wave_height"), minimum=0, maximum=30),
                    "mean_period_s": valid_number(cur_m.get("swell_wave_period"), minimum=0.5, maximum=35),
                    "mean_direction_from_deg": valid_number(cur_m.get("swell_wave_direction"), minimum=0, maximum=359.999),
                    "source": "Open-Meteo Marine", "quality_tier": "provider_point",
                },
                "secondary_swell": _wave_component(
                    cur_m.get("secondary_swell_wave_height"), cur_m.get("secondary_swell_wave_period"), cur_m.get("secondary_swell_wave_direction")
                ),
            } if mar else None,
            "wind_spread": wind_band,
            "gust_spread": gust_band,
        },
    }


def _wave_component(height, period, direction) -> dict | None:
    """One wave-component sub-object, or ``None`` when the component is absent.

    ``total_wave``/``primary_swell`` are always present (the marine core), but
    ``wind_sea``/``secondary_swell`` only exist when the model actually resolves
    them — a flat sea has no wind wave, an isolated swell has no secondary. Keyed
    off a present significant height so a missing component omits its row rather
    than rendering an empty placeholder card.
    """
    h = valid_number(height, minimum=0, maximum=30)
    if h is None:
        return None
    return {
        "significant_height_m": h,
        "mean_period_s": valid_number(period, minimum=0.5, maximum=35),
        "mean_direction_from_deg": valid_number(direction, minimum=0, maximum=359.999),
        "source": "Open-Meteo Marine", "quality_tier": "provider_point",
    }


def _index_marine_hours(marine: dict) -> dict[str, dict]:
    hourly = marine.get("hourly") or {}
    times = hourly.get("time") or []
    total_height = hourly.get("wave_height") or []
    total_period = hourly.get("wave_period") or []
    total_direction = hourly.get("wave_direction") or []
    wind_wave_height = hourly.get("wind_wave_height") or []
    wind_wave_period = hourly.get("wind_wave_period") or []
    wind_wave_direction = hourly.get("wind_wave_direction") or []
    swell_height = hourly.get("swell_wave_height") or []
    swell_period = hourly.get("swell_wave_period") or []
    swell_direction = hourly.get("swell_wave_direction") or []
    sec_swell_height = hourly.get("secondary_swell_wave_height") or []
    sec_swell_period = hourly.get("secondary_swell_wave_period") or []
    sec_swell_direction = hourly.get("secondary_swell_wave_direction") or []
    sst = hourly.get("sea_surface_temperature") or []
    by_time: dict[str, dict] = {}
    for i, instant in enumerate(provider_axis_utc(times, provider_timezone(marine))):
        if instant is None:
            continue
        by_time[instant.isoformat()] = {
            # Deprecated compatibility fields retain their physical meaning:
            # they contain primary swell only, never total-wave values.
            "swell": valid_number(swell_height[i] if i < len(swell_height) else None, minimum=0, maximum=30),
            "period": valid_number(swell_period[i] if i < len(swell_period) else None, minimum=0.5, maximum=35),
            "swell_dir": valid_number(swell_direction[i] if i < len(swell_direction) else None, minimum=0, maximum=359.999),
            "waves": {
                "total_wave": {
                    "significant_height_m": valid_number(total_height[i] if i < len(total_height) else None, minimum=0, maximum=30),
                    "mean_period_s": valid_number(total_period[i] if i < len(total_period) else None, minimum=0.5, maximum=35),
                    "mean_direction_from_deg": valid_number(total_direction[i] if i < len(total_direction) else None, minimum=0, maximum=359.999),
                    "source": "Open-Meteo Marine", "quality_tier": "provider_point",
                },
                "wind_sea": _wave_component(
                    wind_wave_height[i] if i < len(wind_wave_height) else None,
                    wind_wave_period[i] if i < len(wind_wave_period) else None,
                    wind_wave_direction[i] if i < len(wind_wave_direction) else None,
                ),
                "primary_swell": {
                    "significant_height_m": valid_number(swell_height[i] if i < len(swell_height) else None, minimum=0, maximum=30),
                    "mean_period_s": valid_number(swell_period[i] if i < len(swell_period) else None, minimum=0.5, maximum=35),
                    "mean_direction_from_deg": valid_number(swell_direction[i] if i < len(swell_direction) else None, minimum=0, maximum=359.999),
                    "source": "Open-Meteo Marine", "quality_tier": "provider_point",
                },
                "secondary_swell": _wave_component(
                    sec_swell_height[i] if i < len(sec_swell_height) else None,
                    sec_swell_period[i] if i < len(sec_swell_period) else None,
                    sec_swell_direction[i] if i < len(sec_swell_direction) else None,
                ),
            },
            "sst": valid_number(sst[i] if i < len(sst) else None, minimum=-5, maximum=45),
        }
    return by_time


def _merge_hours(forecast: dict, marine: dict, models: list[str], profile=None, calibrations=None) -> list[dict]:
    hourly = forecast.get("hourly") or {}
    times = hourly.get("time") or []
    multi = len(models) > 1

    def candidate_columns(name: str) -> list[list]:
        candidates: list[list] = []
        if multi:
            for model in models:
                member = hourly.get(f"{name}_{model}")
                if isinstance(member, list):
                    candidates.append(member)
        shared = hourly.get(name)
        if isinstance(shared, list):
            candidates.append(shared)
        return candidates

    weather_columns = {
        name: candidate_columns(name)
        for name in (
            "temperature_2m", "precipitation", "apparent_temperature",
            "cloud_cover", "pressure_msl", "uv_index", "weather_code", "is_day",
        )
    }
    marine_by_time = _index_marine_hours(marine)
    timezone_name = provider_timezone(forecast)
    reference = provider_time_utc((forecast.get("current") or {}).get("time"), timezone_name)
    coastal_normal = getattr(profile, "coastal_normal_deg", None) if profile else None
    coastal_profile_reviewed_at = (
        getattr(profile, "reviewed_at", None) if coastal_normal is not None else None
    )
    quality_tier = getattr(profile, "quality_tier", "coordinates") if profile else "coordinates"

    hours: list[dict] = []
    for i, valid_at in enumerate(provider_axis_utc(times, timezone_name)):
        if valid_at is None:
            continue

        def value_at(name: str, **bounds):
            for values in weather_columns[name]:
                value = valid_number(values[i] if i < len(values) else None, **bounds)
                if value is not None:
                    return value
            return None

        # Keep the provider's complete current-day forecast. The Spot-Daten
        # chart deliberately presents a stable 06:00–22:00 day grid, including
        # hours that elapsed since this provider run was fetched.
        lead_hours = max(0.0, (valid_at - reference).total_seconds() / 3600) if reference and valid_at else float(i)
        consensus = _wind_consensus_at(hourly, models, i, lead_hours, profile, calibrations)
        wind_band = None if consensus is None or consensus.member_count < 2 else {
            "median": _knots(consensus.speed_ms), "low": _knots(consensus.low_ms),
            "high": _knots(consensus.high_ms), "n": consensus.member_count,
        }
        # Per-model wind (knots) behind the band, keyed by Open-Meteo model id:
        # the Daten page lets riders pick models and see what each one says.
        wind_models = None if wind_band is None else {
            model: _knots(speed) for model, speed in consensus.members.items()
        }
        utc_time = valid_at.isoformat()
        m = marine_by_time.get(utc_time, {})
        code_value = value_at("weather_code", minimum=0)
        code = int(code_value) if code_value is not None else None
        is_day = value_at("is_day", minimum=0, maximum=1)
        hours.append(
            {
                "time": utc_time,
                "wind": _knots(consensus.speed_ms) if consensus else None,
                "gust": _knots(consensus.gust_ms) if consensus and consensus.gust_ms is not None and consensus.gust_ms >= consensus.speed_ms else None,
                "wind_ms": round(consensus.speed_ms, 3) if consensus else None,
                "gust_ms": round(consensus.gust_ms, 3) if consensus and consensus.gust_ms is not None and consensus.gust_ms >= consensus.speed_ms else None,
                "dir": round(consensus.direction_deg, 1) if consensus and consensus.direction_deg is not None else None,
                "wind_u_ms": _wind_uv(consensus)[0],
                "wind_v_ms": _wind_uv(consensus)[1],
                "air": value_at("temperature_2m", minimum=-90, maximum=60),
                "apparent_temperature_c": value_at("apparent_temperature", minimum=-100, maximum=70),
                "precip": value_at("precipitation", minimum=0, maximum=500),
                "cloud_cover_pct": value_at("cloud_cover", minimum=0, maximum=100),
                "pressure_msl_hpa": value_at("pressure_msl", minimum=800, maximum=1100),
                "uv_index": value_at("uv_index", minimum=0),
                "weather_code": code,
                "weather_condition": weather_condition(code),
                "is_day": bool(is_day) if is_day is not None else None,
                "swell": m.get("swell"),
                "period": m.get("period"),
                "swell_dir": m.get("swell_dir"),
                "coastal_normal_deg": coastal_normal,
                "coastal_profile_reviewed_at": coastal_profile_reviewed_at,
                "coastal_classification": coastal_class(consensus.direction_deg if consensus else None, coastal_normal),
                "wave_coastal_classification": coastal_class(m.get("swell_dir"), coastal_normal),
                "quality_tier": quality_tier,
                "stale": False,
                "waves": m.get("waves"),
                "observation_type": "forecast",
                "sst": m.get("sst"),
                "wind_spread": wind_band,
                "wind_models": wind_models,
                "_weights": consensus.weights if consensus else {},
            }
        )
    return hours


def _nums(values: list) -> list[float]:
    return [float(v) for v in values if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)]


def _peak_wind_band(hours: list[dict]) -> tuple[float | None, float | None]:
    """Model-spread band (low, high) at the day's peak-wind hour, for the strip."""
    best: tuple[float, float, float] | None = None
    for h in hours:
        wb = h.get("wind_spread")
        w = h.get("wind")
        if not wb or w is None:
            continue
        if best is None or w > best[0]:
            best = (w, wb["low"], wb["high"])
    return (best[1], best[2]) if best else (None, None)


def _day_summary(hours: list[dict]) -> dict:
    winds = _nums([h["wind"] for h in hours])
    gusts = _nums([h["gust"] for h in hours])
    airs = _nums([h["air"] for h in hours])
    swells = _nums([h["swell"] for h in hours])
    total_waves = _nums([((h.get("waves") or {}).get("total_wave") or {}).get("significant_height_m") for h in hours])
    wind_low, wind_high = _peak_wind_band(hours)
    return {
        "wind_avg": round(sum(winds) / len(winds), 1) if winds else None,
        "wind_max": round(max(winds), 1) if winds else None,
        "gust_max": round(max(gusts), 1) if gusts else None,
        "air_min": round(min(airs), 1) if airs else None,
        "air_max": round(max(airs), 1) if airs else None,
        "swell_max": round(max(swells), 1) if swells else None,
        "primary_swell_max": round(max(swells), 1) if swells else None,
        "total_wave_max": round(max(total_waves), 1) if total_waves else None,
        "wind_low": wind_low,
        "wind_high": wind_high,
    }


def _daily_weather(forecast: dict, models: list[str]) -> dict[str, dict]:
    daily = forecast.get("daily") or {}
    dates = daily.get("time") or []
    multi = len(models) > 1

    def candidate_columns(name: str) -> list[list]:
        """Return member columns in model priority order plus a shared column.

        Regional models commonly stop before day ten while global members in
        the same Open-Meteo response continue. Selection therefore happens per
        day and field, not once for the whole column.
        """
        candidates: list[list] = []
        if multi:
            for model in models:
                member = daily.get(f"{name}_{model}")
                if isinstance(member, list):
                    candidates.append(member)
        shared = daily.get(name)
        if isinstance(shared, list):
            candidates.append(shared)
        return candidates

    columns = {name: candidate_columns(name) for name in (
        "temperature_2m_min", "temperature_2m_max", "apparent_temperature_min",
        "apparent_temperature_max", "precipitation_sum", "uv_index_max", "weather_code",
        "sunrise", "sunset", "daylight_duration", "cloud_cover_mean",
        "precipitation_probability_max", "sunshine_duration",
    )}
    timezone_name = provider_timezone(forecast)
    result = {}
    for i, local_date in enumerate(dates):
        def at(name, **bounds):
            for values in columns[name]:
                value = valid_number(values[i] if i < len(values) else None, **bounds)
                if value is not None:
                    return value
            return None

        def instant_at(name):
            for values in columns[name]:
                raw = values[i] if i < len(values) else None
                if instant := provider_time_utc(raw, timezone_name):
                    return instant
            return None

        minimum, maximum = at("temperature_2m_min"), at("temperature_2m_max")
        if minimum is not None and maximum is not None and minimum > maximum:
            minimum = maximum = None
        code_value = at("weather_code", minimum=0)
        code = int(code_value) if code_value is not None else None
        sunrise, sunset = instant_at("sunrise"), instant_at("sunset")
        daylight = at("daylight_duration", minimum=0, maximum=86400)
        sunshine = at("sunshine_duration", minimum=0, maximum=86400)
        solar_state = "normal" if sunrise and sunset else "polar_day" if daylight is not None and daylight >= 86399 else "polar_night" if daylight == 0 else "unavailable"
        result[str(local_date)] = {
            "local_date": str(local_date), "temperature_min_c": minimum,
            "temperature_max_c": maximum, "apparent_temperature_min_c": at("apparent_temperature_min"),
            "apparent_temperature_max_c": at("apparent_temperature_max"),
            "precipitation_sum_mm": at("precipitation_sum", minimum=0),
            "precipitation_probability_max_pct": at("precipitation_probability_max", minimum=0, maximum=100),
            "cloud_cover_mean_pct": at("cloud_cover_mean", minimum=0, maximum=100),
            "uv_index_max": at("uv_index_max", minimum=0), "weather_code": code,
            "weather_condition": weather_condition(code),
            "sunshine_duration_hours": round(sunshine / 3600, 1) if sunshine is not None else None,
            "sunrise_at": sunrise.isoformat() if sunrise else None,
            "sunset_at": sunset.isoformat() if sunset else None, "solar_state": solar_state,
        }
    return result


def _day_confidence(hours: list[dict], day_index: int) -> tuple[str, str]:
    """Confidence from the day's mean wind model-disagreement, plus its source.

    Falls back to the calendar tier when the day has no hour with >= 2 models
    reporting (graceful degradation -- e.g. single-model coverage). The source
    ("spread" vs "calendar") lets the client show when confidence is backed by
    real model disagreement versus the coarser calendar heuristic.
    """
    widths = [
        wb["high"] - wb["low"]
        for h in hours
        if (wb := h.get("wind_spread")) and wb["n"] >= 2
    ]
    if not widths:
        return confidence_for_day(day_index), "calendar"
    return confidence_from_spread(sum(widths) / len(widths)), "spread"


def get_forecast_series(
    spot_id,
    days: int = MAX_FORECAST_DAYS,
    *,
    db: Session,
    client: OpenMeteoClient | None = None,
    cache: Cache | None = None,
) -> dict:
    """Daily + hourly forecast with a consensus band and per-day confidence.

    Returns at most :data:`MAX_FORECAST_DAYS` days (the horizon is hard-capped).
    Every returned day contains the provider's real hourly detail. No hourly
    values are synthesized from daily summaries.
    """
    client = client or default_client()
    cache = cache or default_cache()
    days = max(1, min(days, MAX_FORECAST_DAYS))

    spot = _load_spot(db, spot_id)
    lat, lon = _spot_coords(spot)
    primary_model, models = _model_set(lat, lon, spot.model_pref)

    fc = _cached_forecast(
        lat, lon, primary_model, ",".join(models), client=client, cache=cache
    )
    mar, marine_diagnostics = marine_for_spot(spot, lat, lon, client=client, cache=cache)
    resolved_profile = resolve_weather_profile(getattr(spot, "weather_profile", None))
    # Open-Meteo does not reliably expose a run time for every selected model.
    # The cache capture is the stable sample identity: repeated requests for the
    # same provider payload therefore hit the verification uniqueness key.
    issued_at = _forecast_sample_issued_at(fc)
    calibrations = load_calibrations(db, spot.id)
    _store_forecast_samples_once(db, spot.id, fc, models, issued_at, cache)
    hours = _merge_hours(fc, mar, models, resolved_profile, calibrations)

    instants = [h["time"] for h in hours]
    if instants != sorted(instants) or len(instants) != len(set(instants)):
        raise ValueError("forecast hourly time axis must be strictly sorted and unique")
    timezone_name = provider_timezone(fc)
    timezone_info = ZoneInfo(timezone_name)
    daily_weather = _daily_weather(fc, models)

    # Group hours by calendar date, preserving order.
    by_date: dict[str, list[dict]] = {}
    for h in hours:
        date = datetime.fromisoformat(h["time"]).astimezone(timezone_info).date().isoformat()
        by_date.setdefault(date, []).append(h)

    ordered_dates = list(by_date.keys())[:days]  # hard horizon cap
    day_records = []
    for i, date in enumerate(ordered_dates):
        confidence, confidence_source = _day_confidence(by_date[date], i)
        day_records.append({
            "date": date,
            "local_date": date,
            "confidence": confidence,
            "confidence_source": confidence_source,
            "summary": {**_day_summary(by_date[date]), **daily_weather.get(date, {})},
            "hours": by_date[date],
            "detail": "hourly",
        })

    generated_at = datetime.now(timezone.utc)
    marine_used = marine_diagnostics.get("used_coordinate")
    for hour in hours:
        hour["provenance"] = {
            "source_type": "forecast", "observation_type": "forecast",
            "source": "model", "provider": "Surfwinddata Forecast · Open-Meteo",
            "model": None, "model_family": None, "model_run": None,
            "model_run_at": None, "model_run_quality": "capture-time-only",
            "issued_at": None, "observation_at": None,
            "valid_at": hour["time"], "captured_at": generated_at,
            "calculated_at": generated_at, "spot_timezone": timezone_name,
            "requested_coordinate": {"latitude": lat, "longitude": lon},
            "used_coordinate": marine_used, "grid_distance_km": marine_diagnostics.get("grid_distance_km"),
            "spatial_resolution_km": None, "temporal_resolution_minutes": 60,
            "age_seconds": 0, "stale": False,
            "availability": Availability.AVAILABLE.value, "quality_tier": resolved_profile.quality_tier if resolved_profile else "coordinates",
            "attribution": [{"provider": "Open-Meteo", "text": "Vorhersagedaten via Open-Meteo"}],
            "uncertainty": "determined" if hour.get("wind_spread") else "not_determined",
            "data_issues": hour.get("data_issues", []),
        }

    return {
        "spot_id": spot.id,
        "model": primary_model,
        "models": models,
        "generated_at": generated_at.isoformat(),
        "observation_type": "forecast",
        "contract_version": WEATHER_CONTRACT_VERSION,
        "product_version": FORECAST_PRODUCT_VERSION,
        "timezone": timezone_name,
        "calibrated": bool(calibrations),
        "availability": {
            "atmosphere": Availability.AVAILABLE.value,
            "solar": Availability.AVAILABLE.value if daily_weather else Availability.UNAVAILABLE_PROVIDER.value,
            "marine": marine_diagnostics["status"],
        },
        "correction": correction_summary(resolved_profile, get_settings().wind_sector_blend),
        "days": day_records,
        "internal": {
            "units": "m/s",
            "consensus_version": "family-uv-v1",
            "physics_version": getattr(getattr(spot, "weather_profile", None), "physics_version", "wind-v1"),
            "quality_tier": resolved_profile.quality_tier if resolved_profile else "coordinates",
            "calibrated": bool(calibrations),
            "physics_shadow": physics_shadow(spot, resolved_profile),
            "model_run_quality": "capture-time-only",
            "weather_contract_version": WEATHER_CONTRACT_VERSION,
            "weather_mapping_version": WMO_MAPPING_VERSION,
            "marine": marine_diagnostics,
            "horizons": {
                "atmosphere_hours": len(hours),
                "marine_hours": len(_index_marine_hours(mar)),
                "daily_days": len(daily_weather),
            },
        },
    }
