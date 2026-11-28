from datetime import timedelta
from types import SimpleNamespace

import pytest

from scripts.europe_wind_accuracy import bias_holdout, member_errors, scores, slot_coverage, timestamp


def test_slot_coverage_deduplicates_and_excludes_out_of_window_cycles():
    start = timestamp("2026-11-20T00:00:00Z")
    shard = SimpleNamespace(starts_at=start, ends_at=start + timedelta(hours=2))
    rows = [
        ("2026-11-20T00:00:00Z", "partial"), ("2026-11-20T01:00:00+01:00", "success"),
        ("2026-11-20T00:30:00Z", "error"), ("2026-11-20T02:00:00Z", "success"),
    ]
    assert slot_coverage(rows, shard, 30) == {
        "expected": 4, "missing": 2, "error": 1, "partial": 0, "success": 1,
    }


def test_exact_member_requires_pre_observation_capture_and_circular_direction():
    observed = timestamp("2026-11-20T12:00:00Z")
    member = {
        "model_run_at": "2026-11-20T06:00:00Z", "valid_at": observed.isoformat(),
        "available_at": "2026-11-20T09:00:00Z", "fetched_at": "2026-11-20T09:00:00Z",
        "model_run_id": "run", "endpoint_sample_hashes": ["lower", "upper"],
        "raw_vector": {"u_ms": 0.1, "v_ms": -5},
    }
    measured = {"u_ms": -0.1, "v_ms": -4}
    bucket, speed_error, direction_error, _ = member_errors(member, observed, measured)
    assert bucket == "06-12h"
    assert speed_error == pytest.approx(1, abs=0.01)
    assert direction_error == pytest.approx(2.578, abs=0.01)
    assert member_errors(member, observed, {"u_ms": 0, "v_ms": -2})[2] is None
    member["fetched_at"] = "2026-11-20T12:00:01Z"
    with pytest.raises(ValueError, match="timing"):
        member_errors(member, observed, measured)


def test_scores_report_signed_bias_and_direction_denominator():
    assert scores([(2, 30), (-4, None)]) == {
        "pairs": 2, "direction_pairs": 1, "speed_mae_ms": 3,
        "speed_bias_ms": -1, "direction_mae_deg": 30,
    }


def test_bias_holdout_keeps_training_separate_and_matches_the_raw_cohort():
    cutoff = timestamp("2026-11-18T00:00:00Z")
    candidates = {
        ("station", cutoff - timedelta(minutes=i + 1), "provider", "model"):
        (None, "06-12h", (3, None), 2)
        for i in range(60)
    }
    candidates["station", cutoff, "provider", "model"] = (None, "06-12h", (1, None), 1)
    candidates["new-station", cutoff, "provider", "model"] = (None, "06-12h", (6, None), 1)
    result = bias_holdout(candidates, cutoff)
    assert result["holdout_model_pairs"] == 2
    assert result["compared_model_pairs"] == 1
    overall = next(row for row in result["scores"] if row["lead"] == "all")
    assert overall["raw_signed_error_ms"] == 1
    assert overall["bias_only_signed_error_ms"] == -1
