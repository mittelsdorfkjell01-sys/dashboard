from scripts.platform_usage_monitor import Reading, decide, vercel_readings


def test_vercel_allowances_become_readings():
    usage = {"allowances": [
        {"name": "Active CPU", "used": 3.43, "included": 4, "limit": 4, "unit": "hours"},
        {"name": "No limit", "used": 1, "included": 0, "limit": None, "unit": "x"},
    ]}
    readings = vercel_readings(usage)
    assert [r.name for r in readings] == ["Vercel Active CPU"]
    assert round(readings[0].percent) == 86


def test_alert_at_70_resolve_below_60_hold_between():
    readings = [Reading("a", 71, 100, ""), Reading("b", 59, 100, ""), Reading("c", 65, 100, "")]
    assert [action for action, _ in decide(readings)] == ["open", "resolve", "ok"]
