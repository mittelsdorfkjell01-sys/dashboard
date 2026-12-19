"""Publish the currently usable hours of a committed public snapshot to R2 Standard."""

from datetime import datetime, timedelta, timezone
from functools import lru_cache
import json
import logging
import os


# 46 spots per scheduled batch today; allow retries and manual runs.
R2_ATTEMPTS_PER_HOUR = 250


def _reserve_attempt():
    from app.db.session import SessionLocal
    from app.media.budget import budget_consume

    # budget_consume uses an atomic Postgres upsert and commits before returning.
    # A failed reservation raises before either R2 operation can start.
    with SessionLocal() as db:
        used = budget_consume(db, "r2_forecast")
    if used in (R2_ATTEMPTS_PER_HOUR * 4 // 5, R2_ATTEMPTS_PER_HOUR):
        message = f"R2 forecast budget: {used}/{R2_ATTEMPTS_PER_HOUR} attempts this UTC hour."
        logging.getLogger(__name__).warning(message)
        if os.environ.get("GITHUB_ACTIONS") == "true":
            print(f"::warning title=R2 forecast budget::{message}", flush=True)
    return used <= R2_ATTEMPTS_PER_HOUR


@lru_cache(maxsize=1)
def _client():
    import boto3
    from botocore.config import Config

    return boto3.client(
        "s3", endpoint_url=os.environ["FORECAST_R2_ENDPOINT"], region_name="auto",
        aws_access_key_id=os.environ["FORECAST_R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["FORECAST_R2_SECRET_ACCESS_KEY"],
        config=Config(connect_timeout=2, read_timeout=4, retries={"total_max_attempts": 1}),
    )


def summary_document(payload, spot_id, generated, valid_until):
    hours = []
    for day in payload.get("days", [])[:2]:
        for hour in day.get("hours", []):
            source = hour.get("provenance") or {}
            if (hour.get("stale") or source.get("stale") or not source.get("valid_at")
                    or source.get("source_type") != "forecast"
                    or source.get("observation_type") != "forecast"
                    or source.get("availability") != "available"):
                continue
            try:
                instant = datetime.fromisoformat(hour["time"].replace("Z", "+00:00"))
            except (KeyError, ValueError, TypeError, AttributeError):
                continue
            tolerance = timedelta(minutes=source.get("temporal_resolution_minutes") or 60)
            if instant.tzinfo and generated - tolerance <= instant <= valid_until + tolerance:
                hours.append(hour)
    return {
        "spot_id": str(spot_id), "model": payload["model"],
        "generated_at": payload["generated_at"], "valid_until": valid_until.isoformat(),
        "timezone": payload.get("timezone") or "UTC", "hours": hours,
    }


def publish_summary(bucket, payload, spot_id, generated, valid_until):
    from botocore.exceptions import ClientError

    if valid_until <= datetime.now(timezone.utc):
        return
    client = _client()
    key = f"v1/{spot_id}.json"
    for attempt in range(3):
        if not _reserve_attempt():
            return
        try:
            current = client.head_object(Bucket=bucket, Key=key)
        except ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
                raise
            condition = {"IfNoneMatch": "*"}
        else:
            previous = current["Metadata"].get("snapshot")
            if previous and datetime.fromisoformat(previous) >= generated:
                return
            condition = {"IfMatch": current["ETag"]}
        document = summary_document(payload, spot_id, generated, valid_until)
        try:
            client.put_object(
                Bucket=bucket, Key=key, ContentType="application/json",
                CacheControl="public, max-age=60, must-revalidate",
                Metadata={"snapshot": generated.isoformat()},
                Body=json.dumps(document, allow_nan=False, separators=(",", ":")).encode(),
                **condition,
            )
            return
        except ClientError as exc:
            if attempt == 2 or exc.response["ResponseMetadata"]["HTTPStatusCode"] not in (409, 412):
                raise
