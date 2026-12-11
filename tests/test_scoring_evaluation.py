from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import uuid

import pytest

from app.scoring.params import get_params
from app.scoring.personal.calibration import band_factor_proposal
from app.scoring.personal.metrics import recommendation_quality
from app.scoring.personal.social import bayesian_positive_share


def test_scoring_param_database_errors_are_not_silently_hidden() -> None:
    class BrokenSession:
        def scalar(self, _statement):
            raise RuntimeError("database unavailable")

    with pytest.raises(RuntimeError, match="database unavailable"):
        get_params("kitesurf", BrokenSession())


def test_social_signal_shrinks_and_enforces_minimum_group() -> None:
    hidden = bayesian_positive_share(
        [("a", True), ("b", False)], min_group_size=3,
    )
    assert hidden.available is False
    assert hidden.score == 0.5

    visible = bayesian_positive_share(
        [("a", False), ("a", True), ("b", True), ("c", False)],
        min_group_size=3,
    )
    assert visible.available is True
    assert visible.group_size == 3
    assert visible.positive_count == 2
    assert visible.score == pytest.approx(4.5 / 8)


def test_band_calibration_requires_sample_floor_and_uses_worthwhile_rows() -> None:
    current = {
        "k_board": {"twintip": 2.2, "foil": 1.4},
        "f_lo": 0.8,
        "f_hi": 1.35,
    }
    sample = {
        "outcome": "worthwhile",
        "weight_kg": 80,
        "kite_size": 10,
        "board_type": "twintip",
        "wind_kt": 18,
    }
    assert band_factor_proposal([sample], current, minimum_checkins=2)["eligible"] is False
    result = band_factor_proposal(
        [sample, {**sample, "wind_kt": 20}, {**sample, "outcome": "not_worthwhile"}],
        current,
        minimum_checkins=2,
    )
    assert result["eligible"] is True
    assert result["sample_count"] == 2
    assert result["proposal"]["k_board"]["twintip"] == pytest.approx(2.375)


class _FakeMetricsDb:
    def __init__(self, logs: list, events: list) -> None:
        self.values = iter((logs, events))

    def scalars(self, _statement):
        return next(self.values)


def test_online_metrics_are_segmented_by_surface_and_params_version() -> None:
    now = datetime.now(timezone.utc)
    log_id = uuid.uuid4()
    actor_id = uuid.uuid4()
    spot_id = uuid.uuid4()
    log = SimpleNamespace(
        id=log_id,
        spot_id=spot_id,
        surface="now",
        audience_segment="logged_profile",
        params_version=4,
        app_user_id=actor_id,
        created_at=now - timedelta(minutes=10),
    )
    events = [
        SimpleNamespace(
            recommendation_log_id=log_id,
            app_user_id=actor_id,
            anon_id=None,
            spot_id=spot_id,
            surface="now",
            type=event_type,
            context={"outcome": "worthwhile"} if event_type == "session_checkin" else {},
            created_at=now - timedelta(minutes=5),
        )
        for event_type in ("impression", "click", "favorite_add", "session_checkin")
    ]
    result = recommendation_quality(_FakeMetricsDb([log], events), days=30)
    assert result["rows"] == [{
        "surface": "now",
        "audience": "logged_profile",
        "params_version": 4,
        "impressions": 1,
        "ctr": 1.0,
        "favorite_rate": 1.0,
        "checkin_rate": 1.0,
        "worthwhile_share": 1.0,
        "checkins_with_outcome": 1,
    }]
