from datetime import datetime, timedelta, timezone
from unittest.mock import Mock

from app.forecast import r2_summary


def test_summary_filters_hours_and_writes_only_newer_generation(monkeypatch):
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
