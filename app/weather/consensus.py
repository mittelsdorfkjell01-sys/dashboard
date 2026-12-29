"""Family-weighted wind consensus calculated in vector space."""

from __future__ import annotations

from dataclasses import dataclass, field
import math

from app.weather.catalog import family_for
from app.weather.vectors import weighted_vector_mean
from app.weather.weights import normalized_model_weights


@dataclass(frozen=True)
class WindMember:
    model_id: str
    speed_ms: float
    direction_deg: float
    gust_ms: float | None = None


@dataclass(frozen=True)
class WindConsensus:
    speed_ms: float
    direction_deg: float | None
    gust_ms: float | None
    low_ms: float
    high_ms: float
    member_count: int
    weights: dict[str, float]
    # Each valid member's own (corrected) speed, so the Daten page can name
    # which model says what; low/high above are their extremes.
    members: dict[str, float] = field(default_factory=dict)


def calculate_wind_consensus(
    members: list[WindMember], lead_hours: float, *, multipliers: dict[str, float] | None = None
) -> WindConsensus | None:
    # Invalid provider values must not enter vector maths. A single valid model
    # remains an explicitly low-confidence fallback; it is never a consensus.
    valid = []
    for member in members:
        if not (math.isfinite(member.speed_ms) and 0 <= member.speed_ms <= 75
                and math.isfinite(member.direction_deg) and 0 <= member.direction_deg < 360):
            continue
        gust = member.gust_ms
        if gust is not None and not (math.isfinite(gust) and 0 <= gust <= 100):
            gust = None
        valid.append(WindMember(member.model_id, member.speed_ms, member.direction_deg, gust))
    if not valid:
        return None
    weights = normalized_model_weights(
        ((member.model_id, family_for(member.model_id)) for member in valid), lead_hours, multipliers
    )
    speed, direction = weighted_vector_mean(
        (member.speed_ms, member.direction_deg, weights[member.model_id]) for member in valid
    )
    gust_members = [member for member in valid if member.gust_ms is not None]
    gust_weight = sum(weights[member.model_id] for member in gust_members)
    gust = (
        sum(member.gust_ms * weights[member.model_id] for member in gust_members) / gust_weight
        if gust_weight > 0
        else None
    )
    if gust is not None:
        gust = max(speed, gust)
    return WindConsensus(
        speed_ms=speed,
        direction_deg=direction,
        gust_ms=gust,
        low_ms=min(member.speed_ms for member in valid),
        high_ms=max(member.speed_ms for member in valid),
        member_count=len(valid),
        weights=weights,
        members={member.model_id: member.speed_ms for member in valid},
    )
