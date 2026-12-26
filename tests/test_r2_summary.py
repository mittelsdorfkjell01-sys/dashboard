from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

from app.forecast import r2_summary


def test_summary_filters_hours_and_writes_only_newer_generation(monkeypatch):
    monkeypatch.setattr(r2_summary, "_reserve_attempt", lambda: True)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=3)
    source = {"valid_at": now.isoformat(), "source_type": "forecast",
              "observation_type": "forecast", "availability": "available"}
    hour = {"time": now.isoformat(), "wind": 18, "provenance": source}
    payload = {"model": "surfwinddata", "generated_at": now.isoformat(), "days": [
        {"hours": [hour, {**hour, "stale": True}, {**hour, "time": (now + timedelta(days=2)).isoformat()}]}
    ]}
    doc = r2_summary.summary_document(payload, "spot", now, expires)
    assert doc["hours"] == [hour]
    client = Mock()
    monkeypatch.setattr(r2_summary, "_client", lambda: client)
    client.head_object.return_value = {"Metadata": {"snapshot": expires.isoformat()}, "ETag": "new"}
    r2_summary.publish_summary("bucket", payload, "spot", now, expires)
    client.put_object.assert_not_called()
    client.head_object.return_value = {"Metadata": {}, "ETag": "old"}
    r2_summary.publish_summary("bucket", payload, "spot", now, expires)
    args = client.put_object.call_args.kwargs
    assert args["IfMatch"] == "old"
    assert args["Key"] == "v1/spot.json"

def test_atomic_hourly_cap_warns_and_blocks_retries(db, monkeypatch, capsys):
    from concurrent.futures import ThreadPoolExecutor
    from sqlalchemy import delete
    from app.models import MediaProviderBudget

    db.execute(delete(MediaProviderBudget).where(MediaProviderBudget.provider == "r2_forecast"))
    db.commit()
    monkeypatch.setattr(r2_summary, "R2_ATTEMPTS_PER_HOUR", 5)
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sum(pool.map(lambda _: r2_summary._reserve_attempt(), range(10))) == 5
    output = capsys.readouterr().out
    assert output.count("::warning") == 2
    assert "4/5" in output and "5/5" in output
    client = Mock()
    monkeypatch.setattr(r2_summary, "_client", lambda: client)
    now = datetime.now(timezone.utc)
    r2_summary.publish_summary("bucket", {}, "spot", now, now + timedelta(hours=1))
    client.head_object.assert_not_called()
    client.put_object.assert_not_called()


def test_full_forecast_goes_to_v2_once_per_generation(monkeypatch):
    monkeypatch.setattr(r2_summary, "_reserve_attempt", lambda: True)
    client = Mock()
    monkeypatch.setattr(r2_summary, "_client", lambda: client)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=3)
    document = {"spot_id": "spot", "days": [{"hours": []}]}
    client.head_object.side_effect = r2_summary_missing()
    r2_summary.publish_forecast("bucket", document, "spot", now, expires)
    args = client.put_object.call_args.kwargs
    assert args["Key"] == "v2/spot.json"
    assert args["IfNoneMatch"] == "*"
    assert args["CacheControl"] == "public, max-age=300, s-maxage=300"
    assert args["Metadata"] == {"snapshot": now.isoformat()}
    assert b'"spot_id":"spot"' in args["Body"]
    # An expired snapshot is never uploaded.
    client.reset_mock()
    r2_summary.publish_forecast("bucket", document, "spot", now, now - timedelta(seconds=1))
    client.head_object.assert_not_called()


def r2_summary_missing():
    from botocore.exceptions import ClientError

    return ClientError({"ResponseMetadata": {"HTTPStatusCode": 404}, "Error": {}}, "HeadObject")
