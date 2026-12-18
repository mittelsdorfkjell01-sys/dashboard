"""Every table must say how it stays bounded (see app/db/retention_registry)."""

from __future__ import annotations

import re
from pathlib import Path

import app.models  # noqa: F401  (registers every table)
from app.db.base import Base
from app.db.retention_registry import RULES, classified

ROOT = Path(__file__).resolve().parents[1]


def test_every_table_is_registered():
    registry = classified()
    tables = {table.name for table in Base.metadata.tables.values()}
    missing = sorted(tables - set(registry))
    stale = sorted(set(registry) - tables)
    assert not missing, (
        "New tables need a retention entry in app/db/retention_registry.py "
        f"(RULES, KEEP, STATE or DEBT): {missing}"
    )
    assert not stale, f"Registry names tables that no longer exist: {stale}"


def test_schema_split_matches_models():
    from app.db.base import schema_of

    for table in Base.metadata.tables.values():
        assert table.schema == schema_of(table.name), table.name


def test_rules_name_a_real_maintenance_step():
    script = (ROOT / "scripts" / "maintenance_retention.py").read_text(encoding="utf-8")
    steps = set(re.findall(r'\("(\w+)", \w+, ', script))
    workflow = ROOT / ".github" / "workflows" / "maintenance-retention.yml"
    assert workflow.exists()
    assert "scripts.maintenance_retention" in workflow.read_text(encoding="utf-8")
    for table, rule in RULES.items():
        step = rule.split(": ", 1)[1].split(" ", 1)[0]
        assert step in steps, f"{table}: step {step!r} not in maintenance script"
