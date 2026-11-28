"""Offline verification of archived raw model members against campaign measurements."""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
from statistics import median

from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool

from app.config import _normalize_pg_driver
from app.models import (
    WeatherObservation,
    WeatherStation,
    WeatherStationCaptureCycle,
    WeatherStationModelResidual,
)
from app.weather.europe_campaign import load_campaign
from app.weather.verification import MIN_CALIBRATION_SAMPLES
from scripts.europe_measurement_shards import load_shards


RAW_WIND_FLAGS = {"campaign_shadow_only", "station_profile_missing", "single_model_member"}
PEER_MODEL_FLAGS = {
    "model_member_missing", "model_run_not_prior_to_observation", "model_grid_too_distant",
    "model_lead_exceeded", "model_time_not_bracketed", "model_interpolation_span_exceeded",
}


def timestamp(value: str) -> datetime:
    result = datetime.fromisoformat(value)
    if result.utcoffset() is None:
        raise ValueError("timezone required")
    return result.astimezone(timezone.utc)


def vector(value: dict) -> tuple[float, float | None]:
    u, v = float(value["u_ms"]), float(value["v_ms"])
    if not (math.isfinite(u) and math.isfinite(v)):
        raise ValueError("non-finite vector")
    return math.hypot(u, v), math.degrees(math.atan2(-u, -v)) % 360 if u or v else None


def member_errors(member: dict, observed: datetime, measured: dict):
    issue = timestamp(member["model_run_at"])
    validity = timestamp(member["valid_at"])
    if not (
        issue < observed == validity
        and issue <= timestamp(member["available_at"]) <= observed
        and timestamp(member["fetched_at"]) <= observed
        and member["model_run_id"]
        and all(member["endpoint_sample_hashes"])
        and len(member["endpoint_sample_hashes"]) == 2
    ):
        raise ValueError("unproven timing or provenance")
    measured_speed, measured_dir = vector(measured)
    forecast_speed, forecast_dir = vector(member["raw_vector"])
    lead = (observed - issue).total_seconds() / 3600
    bucket = next((f"{a:02d}-{b:02d}h" for a, b in ((0, 6), (6, 12), (12, 24), (24, 48), (48, 72))
                   if a <= lead < b), "72h+")
    direction_error = None
    if measured_speed >= 3 and forecast_dir is not None and measured_dir is not None:
        direction_error = abs((forecast_dir - measured_dir + 180) % 360 - 180)
    return bucket, forecast_speed - measured_speed, direction_error, issue


def slot_coverage(rows, shard, interval_minutes):
    interval = timedelta(minutes=interval_minutes)
    expected = int((shard.ends_at - shard.starts_at) // interval)
    slots = {}
    priority = {"error": 0, "partial": 1, "success": 2}
    for label, status in rows:
        try:
            delta = timestamp(label) - shard.starts_at
        except (TypeError, ValueError):
            continue
        index, remainder = divmod(delta, interval)
        if remainder or not 0 <= index < expected or status not in priority:
            continue
        if index not in slots or priority[status] > priority[slots[index]]:
            slots[index] = status
    counts = Counter(slots.values())
    return {"expected": expected, "missing": expected - len(slots),
            **{status: counts[status] for status in priority}}


def scores(samples):
    speed = [item[0] for item in samples]
    direction = [item[1] for item in samples if item[1] is not None]

    def mean(values):
        return round(math.fsum(values) / len(values), 4) if values else None

    return {
        "pairs": len(samples), "direction_pairs": len(direction),
        "speed_mae_ms": mean([abs(value) for value in speed]),
        "speed_bias_ms": mean(speed), "direction_mae_deg": mean(direction),
    }


def bias_holdout(candidates, cutoff):
    """Fit station/model/lead medians before a fixed final-shard holdout."""
    training = defaultdict(list)
    for (station, observed, provider, model), (_, lead, errors, _) in candidates.items():
        if observed < cutoff:
            training[station, provider, model, lead].append(errors[0])
    fitted = {
        key: median(errors) for key, errors in training.items()
        if len(errors) >= MIN_CALIBRATION_SAMPLES
    }
    groups = defaultdict(list)
    holdout_pairs = used_pairs = 0
    for (station, observed, provider, model), (_, lead, errors, measured_speed) in candidates.items():
        if observed < cutoff:
            continue
        holdout_pairs += 1
        bias = fitted.get((station, provider, model, lead))
        if bias is None:
            continue
        used_pairs += 1
        raw_error = errors[0]
        corrected_error = max(0, measured_speed + raw_error - bias) - measured_speed
        groups[provider, model, "all"].append((station, raw_error, corrected_error))
        groups[provider, model, lead].append((station, raw_error, corrected_error))
    results = []
    for (provider, model, lead), rows in sorted(groups.items()):
        baseline = scores([(raw, None) for _, raw, _ in rows])
        corrected = scores([(adjusted, None) for _, _, adjusted in rows])
        station_deltas = defaultdict(list)
        for station, raw, adjusted in rows:
            station_deltas[station].append(abs(adjusted) - abs(raw))
        deltas = [math.fsum(values) / len(values) for values in station_deltas.values()]
        results.append({
            "provider": provider, "model": model, "lead": lead, "pairs": len(rows),
            "stations": len(deltas),
            "stations_with_lower_mae": sum(delta < -1e-9 for delta in deltas),
            "raw_mae_ms": baseline["speed_mae_ms"],
            "bias_only_mae_ms": corrected["speed_mae_ms"],
            "raw_signed_error_ms": baseline["speed_bias_ms"],
            "bias_only_signed_error_ms": corrected["speed_bias_ms"],
            "station_balanced_mae_delta_ms": round(math.fsum(deltas) / len(deltas), 4),
        })
    return {
        "cutoff_utc": cutoff.isoformat(), "minimum_training_pairs": MIN_CALIBRATION_SAMPLES,
        "fitted_station_model_lead_groups": len(fitted), "holdout_model_pairs": holdout_pairs,
        "compared_model_pairs": used_pairs, "scores": results,
    }


def read_shard(shard, campaign):
    raw = os.environ.get(shard.secret_name, "")
    if not raw:
        raise ValueError("missing shard credentials")
    url = make_url(_normalize_pg_driver(raw))
    if url.database != shard.database_id or not url.host or not url.host.endswith(".neon.tech"):
        raise ValueError("unexpected shard database identity")
    engine = create_engine(url, poolclass=NullPool, connect_args={
        "connect_timeout": 12, "prepare_threshold": None,
    })
    station, obs, residual, cycle = (
        WeatherStation, WeatherObservation, WeatherStationModelResidual, WeatherStationCaptureCycle
    )
    with engine.connect() as conn, conn.begin():
        conn.execute(text("SET TRANSACTION READ ONLY"))
        conn.execute(text("SET LOCAL statement_timeout = '60s'"))
        scope = (
            station.campaign_key == campaign.campaign_id,
            station.provider == campaign.provider,
            obs.observed_at >= shard.starts_at,
            obs.observed_at < shard.ends_at,
            obs.availability_class == "captured_operationally",
            obs.import_status == "accepted",
        )
        cohort = conn.execute(select(
            station.provider_station_id, obs.observed_at,
        ).join(obs, obs.station_id == station.id).where(*scope)).all()
        rows = conn.execute(select(
            station.provider_station_id, residual.observed_at, residual.id,
            residual.qc_status, residual.qc_reasons, residual.model_members,
            residual.measurement_vector, residual.sample_hash,
        ).select_from(residual).join(obs, obs.id == residual.observation_id).join(
            station, station.id == obs.station_id,
        ).where(
            *scope, residual.station_id == station.id,
            residual.observed_at == obs.observed_at,
            residual.baseline_version == "exact-run-bundle-v2",
        )).all()
        slots = conn.execute(select(
            cycle.counts["scheduled_slot"].astext, cycle.status,
        ).where(
            cycle.job_type == "campaign",
            cycle.counts["campaign_id"].astext == campaign.campaign_id,
        )).all()
    return cohort, rows, slot_coverage(slots, shard, campaign.expected_interval_minutes)


def evaluate():
    campaign = load_campaign()
    if datetime.now(timezone.utc) < campaign.ends_at:
        raise ValueError("campaign is still active")
    candidates, cohort, coverage, reasons = {}, set(), {}, Counter()
    invalid_members = 0
    shards = load_shards()
    for shard in shards:
        try:
            observations, rows, coverage[shard.number] = read_shard(shard, campaign)
        except Exception as exc:
            raise SystemExit(f"Shard {shard.number} read failed ({type(exc).__name__})") from None
        cohort.update(tuple(item) for item in observations)
        for station, observed, row_id, status, flags, members, measured, sample_hash in rows:
            reasons.update(set(flags))
            if status not in {"accepted", "degraded"} or not sample_hash:
                continue
            # This evaluates raw per-model winds. Missing local physics or a peer
            # model need not invalidate an independently archived model member.
            if any(flag not in RAW_WIND_FLAGS and flag.partition(":")[0] not in PEER_MODEL_FLAGS
                   for flag in flags):
                continue
            for member in members:
                try:
                    bucket, speed, direction, issue = member_errors(member, observed, measured)
                    measured_speed, _ = vector(measured)
                    key = (station, observed, member["provider"], member["model_id"])
                except (AttributeError, KeyError, TypeError, ValueError):
                    invalid_members += 1
                    continue
                rank = (issue, str(row_id))
                if key not in candidates or rank > candidates[key][0]:
                    candidates[key] = (rank, bucket, (speed, direction), measured_speed)

    station_labels = {station: f"S{i:03d}" for i, station in
                      enumerate(sorted({station for station, _ in cohort}), 1)}
    groups = defaultdict(list)
    for (station, observed, provider, model), (_, lead, errors, _) in candidates.items():
        day = observed.astimezone(timezone.utc).date().isoformat()
        groups[("model", provider, model, "", "", "")].append(errors)
        groups[("lead", provider, model, lead, "", "")].append(errors)
        groups[("station_day_lead", provider, model, lead, station_labels[station], day)].append(errors)
    paired = {(station, observed) for station, observed, _, _ in candidates}
    return {
        "campaign": campaign.campaign_id, "eligible_observations": len(cohort),
        "paired_observations": len(paired), "total_model_pairs": len(candidates),
        "invalid_member_evidence": invalid_members, "qc_reason_counts": dict(reasons),
        "paired_stations": len({station for station, _ in paired}),
        "coverage_by_shard": coverage,
        "bias_holdout": bias_holdout(candidates, shards[-1].starts_at),
        "scores": [
            dict(zip(("scope", "provider", "model", "lead", "station", "utc_day"), key))
            | scores(samples) for key, samples in sorted(groups.items())
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    report = evaluate()
    args.output.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"Paired observations: {report['paired_observations']} / {report['eligible_observations']}")


if __name__ == "__main__":
    main()
