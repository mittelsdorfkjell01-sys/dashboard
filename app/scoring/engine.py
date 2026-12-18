"""The ranking ``Scorer`` seam and its concrete scorers.

Search (Sprint 5) ranks against a continuous 0..1 score; the Sprint 4 engine
provides the real one via :class:`SeasonalRuleScorer` (the default), which reduces
a spot's climatology week to a usable/good share. :class:`InterimScorer` is kept
as a lightweight fallback.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Protocol

# Distance-decay scale (km) for ``score x exp(-d/d0)``. The parameter doc sets a
# global d0 = 40; kept per-sport here so a future override can differentiate.
DEFAULT_D0_KM: dict[str, float] = {
    "kitesurf": 40.0,
    "windsurf": 40.0,
    "wing": 40.0,
    "surf": 40.0,
}
_FALLBACK_D0_KM = 40.0

# Wind band (knots) mapped onto 0..1 for the interim fallback score.
_WIND_LOW_KT = 8.0
_WIND_HIGH_KT = 25.0


class Scorer(Protocol):
    def score(
        self, spot: Any, time_context: dict | None, profile: dict | None
    ) -> float: ...


def _week_of(time_context: dict | None) -> int:
    """1-based week bucket (1..52) from the time context, matching climatology."""
    if time_context and time_context.get("week"):
        return max(1, min(int(time_context["week"]), 52))
    now = (time_context or {}).get("now") or datetime.now(timezone.utc)
    doy = int(now.timetuple().tm_yday)
    return min((doy - 1) // 7, 51) + 1


def _clamp01(x: float) -> float:
    return max(0.0, min(1.0, x))


class InterimScorer:
    """Coarse 0..1 suitability from ERA5 climatology — a Sprint 4 placeholder.

    Uses the median wind (``p50_kt``) of the spot's climatology for the week in
    ``time_context``, normalised across an 8-25 kt band. Falls back to the spot's
    stored ``confidence`` (then 0.5) when no climatology is present. Deterministic
    and dependency-free so ranking/colouring are testable offline.
    """

    def score(
        self, spot: Any, time_context: dict | None = None, profile: dict | None = None
    ) -> float:
        clim = getattr(spot, "climatology", None)
        weeks = (clim or {}).get("weeks") if isinstance(clim, dict) else None
        if weeks:
            week = _week_of(time_context)
            entry = next((w for w in weeks if w.get("week") == week), None)
            p50 = (entry or {}).get("wind", {}).get("p50_kt") if entry else None
            if p50 is not None:
                return _clamp01(
                    (p50 - _WIND_LOW_KT) / (_WIND_HIGH_KT - _WIND_LOW_KT)
                )
        return _confidence_score(spot)


def _confidence_score(spot: Any) -> float:
    """The interim fallback when no climatology week applies."""
    conf = getattr(spot, "confidence", None)
    return _clamp01(conf) if isinstance(conf, (int, float)) else 0.5


class SeasonalRuleScorer:
    """Real ranking score from the Sprint 4 rule engine.

    Reduces the spot's climatology week (for the ``time_context`` week and the
    rider/primary sport) to ``0.6·gut_anteil + 0.4·pct_usable``. Falls back to the
    interim score when the spot has no climatology / sport.
    """

    def __init__(self, db: Any | None = None) -> None:
        self._db = db
        self._fallback = InterimScorer()
        self._params_by_sport: dict[str, dict] = {}

    def score(
        self, spot: Any, time_context: dict | None = None, profile: dict | None = None
    ) -> float:
        from app.scoring.context import (
            primary_sport,
            scoring_sport,
            variant_is_offered,
        )
        from app.scoring.params import SCORING_PARAMS_V1, get_params
        from app.scoring.season_index import week_arrays

        variant = (profile or {}).get("variant")
        if variant:
            # A variant-scoped request. An unproven/absent variant (unbekannt /
            # ungeeignet) is never a positive result, and a foil variant has no
            # proven parameters → "nicht ausreichend bewertet". Both rank at 0
            # so the spot may still be listed but never surfaces as usable.
            if not variant_is_offered(spot, variant):
                return 0.0
            sport = scoring_sport(variant)
            if sport is None or sport not in SCORING_PARAMS_V1:
                return 0.0
        else:
            sport = primary_sport(spot, (profile or {}).get("sport"))

        if sport in SCORING_PARAMS_V1:
            # Resolve via get_params so a deployed scoring_params override wins
            # on the ranking path too (falls back to in-code params if db=None).
            if sport not in self._params_by_sport:
                self._params_by_sport[sport] = get_params(sport, self._db)
            params = self._params_by_sport[sport]
            # The precomputed season index when fresh, else the histograms.
            arrays = week_arrays(
                spot, sport=sport, profile=profile, params=params, variant=variant
            )
            week = _week_of(time_context)
            if arrays is not None and 1 <= week <= len(arrays[0]):
                usable, good = arrays[0][week - 1], arrays[1][week - 1]
                if usable is not None:
                    return _clamp01(0.6 * good + 0.4 * usable)
            # No climatology, or no entry for this week: the interim score
            # would find no p50 either and use the spot's confidence.
            return _confidence_score(spot)
        return self._fallback.score(spot, time_context, profile)


_default_scorer: Scorer | None = None


def default_scorer(db: Any | None = None) -> Scorer:
    """The default ranking scorer.

    With a ``db`` it returns a fresh scorer bound to that session so DB-deployed
    ``scoring_params`` are honoured; without one it returns a cached, db-less
    scorer (in-code params) for pure/offline use.
    """
    if db is not None:
        return SeasonalRuleScorer(db=db)
    global _default_scorer
    if _default_scorer is None:
        _default_scorer = SeasonalRuleScorer()
    return _default_scorer


def distance_decay_d0(sport: str | None, db: Any | None = None) -> float:
    """Resolve the distance-decay scale ``d0`` (km) for a sport.

    Prefers an active ``scoring_params`` row (``params.d0_km``); otherwise uses
    :data:`DEFAULT_D0_KM`, then a global fallback.
    """
    if db is not None and sport:
        from app.scoring.params import get_params

        value = get_params(sport, db).get("d0_km")
        if value is not None:
            return float(value)
    return DEFAULT_D0_KM.get(sport or "", _FALLBACK_D0_KM)
