"""Publish committed public forecasts to R2 Standard as static files.

Two files per spot, served same-origin at https://surfwinddata.com/forecast-files/
(a vercel.json rewrite to the public bucket; see docs/ops/forecast-r2.md):

* ``v1/{spot}.json``: the currently usable hours (spot hints on cards);
* ``v2/{spot}.json``: the complete public 10-day forecast, byte-for-byte the
  document ``GET /spots/{id}/forecast`` serves for that snapshot.

Visitors read these files instead of the API, so the forecast never leaves
Neon on the request path (Neon Free bills every byte read; R2 bills no egress).
"""

from datetime import datetime, timedelta, timezone
from functools import lru_cache
import json
import logging
import os


# Two files per spot and run (~800 spots at launch), plus retries and manual
# runs. Four runs a day stay far below R2's free 1M writes a month:
# 800 spots x 2 files x 4 runs x 31 days = ~200k.
R2_ATTEMPTS_PER_HOUR = int(os.environ.get("FORECAST_R2_ATTEMPTS_PER_HOUR") or 2500)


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


def _publish(bucket, key, build, generated, *, cache_control):
    """Write ``build()`` unless R2 already holds this or a newer generation.

    The document is built only once an attempt is reserved, so an exhausted
    budget costs neither R2 operations nor serialization.
    """
    from botocore.exceptions import ClientError

    client = None
    body = None
    for attempt in range(3):
        if not _reserve_attempt():
            return
        client = client or _client()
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
        if body is None:
            body = json.dumps(build(), allow_nan=False, separators=(",", ":")).encode()
        try:
            client.put_object(
                Bucket=bucket, Key=key, ContentType="application/json",
                CacheControl=cache_control,
                Metadata={"snapshot": generated.isoformat()},
                Body=body,
                **condition,
            )
            return
        except ClientError as exc:
            if attempt == 2 or exc.response["ResponseMetadata"]["HTTPStatusCode"] not in (409, 412):
                raise


def publish_summary(bucket, payload, spot_id, generated, valid_until):
    if valid_until <= datetime.now(timezone.utc):
        return
    _publish(
        bucket, f"v1/{spot_id}.json",
        lambda: summary_document(payload, spot_id, generated, valid_until), generated,
        cache_control="public, max-age=60, s-maxage=60, must-revalidate",
    )


def publish_forecast(bucket, document, spot_id, generated, valid_until):
    """The complete public forecast; the browser applies the stale rules itself."""
    if valid_until <= datetime.now(timezone.utc):
        return
    _publish(
        bucket, f"v2/{spot_id}.json", lambda: document, generated,
        # Five minutes at Vercel's edge and in the browser: a new snapshot lands
        # every few hours, and the edge cache keeps most reads off R2.
        cache_control="public, max-age=300, s-maxage=300",
    )
