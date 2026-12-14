"""„Entdecken“: spots for a time of year and a kind of riding, no place typed.

The search's second tab. Every choice is optional and the axes combine:

* **Wann** — exact weeks (``weeks=a-b``), or flexible: one or more months,
  optionally with a stay length. With a length the ranking looks for each
  spot's best *contiguous* run of that many weeks inside the chosen months
  (three months + "2 Wochen" → the best fortnight in that span), not an
  average over the whole span.
* **Was** — sports (any of them), disciplines per sport, rider level and
  water character. A spot qualifies when it offers at least one chosen sport
  and, for a sport with disciplines picked, at least one of those.

Ranking reuses the open-axis rule (:mod:`app.search.timewindow`): coverage of
good weeks first, mean usability as the tie-breaker. Scores never leave the
server (see the public score contract); the response carries only the order
and, for a stay length, the weeks of each spot's best run.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app.scoring.context import variant_is_offered
from app.scoring.params import WEEK_GOOD_THRESHOLD, get_params
from app.search.pins import spot_brief
from app.search.timewindow import (
    N_WEEKS,
    coverage_intensity,
    months_to_weeks,
    spot_week_scores,
    week_range_to_weeks,
)

# Disciplines offered in the search, per sport. The data model knows variants
# (``kitesurf:classic``, ``windsurf:fin``, the one ``foil`` category) and wave
# character; a "Wave" discipline is a sport plus wavy water or a wave style.
DISCIPLINES: dict[str, tuple[str, ...]] = {
    "kitesurf": ("twintip", "foil", "wave"),
    "windsurf": ("freeride", "wave", "foil"),
}
_BASE_VARIANT = {"kitesurf:twintip": "kitesurf:classic", "windsurf:freeride": "windsurf:fin"}
_WAVE_WATER = frozenset({"welle_klein", "welle_gross"})
_WAVE_STYLE = frozenset({"wave_riding", "wavekite"})

# Search vocabulary → stored keys.
LEVEL_KEYS: dict[str, tuple[str, ...]] = {
    "beginner": ("beginner",),
    "advanced": ("advanced",),
    "expert": ("expert", "competition"),
}
WATER_KEYS: dict[str, tuple[str, ...]] = {
    "flach": ("flach",),
    "chop": ("chop",),
    "welle": ("welle_klein", "welle_gross"),
}
SEARCH_SPORTS: tuple[str, ...] = ("kitesurf", "windsurf", "wing", "surf")
MAX_STAY_WEEKS = 8


# --- time -------------------------------------------------------------------

def window_weeks(months: list[int] | None, week_range: tuple[int, int] | None) -> list[int]:
    """The weeks a selection covers: an exact range, the chosen months, else the year."""
    if week_range:
        return week_range_to_weeks(*week_range)
    if months:
        return months_to_weeks(months)
    return list(range(1, N_WEEKS + 1))


def _runs(weeks: list[int]) -> list[list[int]]:
    """Split weeks into runs of consecutive weeks; the year wraps (52 → 1)."""
    ordered = sorted(set(w for w in weeks if 1 <= w <= N_WEEKS))
    if not ordered:
        return []
    runs: list[list[int]] = [[ordered[0]]]
    for week in ordered[1:]:
        if week == runs[-1][-1] + 1:
            runs[-1].append(week)
        else:
            runs.append([week])
    # December running into January is one stretch, not two.
    if len(runs) > 1 and runs[0][0] == 1 and runs[-1][-1] == N_WEEKS:
        runs[0] = runs.pop() + runs[0]
    return runs


def best_run(
    scores: list[float], weeks: list[int], length: int, threshold: float
) -> tuple[list[int], float, float]:
    """The best ``length`` consecutive weeks inside ``weeks``.

    Returns ``(run, coverage, intensity)``; a stretch shorter than ``length``
    counts as a whole. Ties keep the earlier run, so the answer is stable.
    """
    best: tuple[list[int], float, float] = ([], 0.0, 0.0)
    for run in _runs(weeks):
        size = min(length, len(run))
        for start in range(0, len(run) - size + 1):
            part = run[start:start + size]
            cov, inten = coverage_intensity(scores, part, threshold)
            if (cov, inten) > (best[1], best[2]) or not best[0]:
                best = (part, cov, inten)
    return best


# --- what -------------------------------------------------------------------

def _offers(spot: Any, sport: str) -> bool:
    return sport in (getattr(spot, "sports", None) or [])


def discipline_matches(spot: Any, sport: str, discipline: str) -> bool:
    """Whether a spot suits one discipline of a sport (see :data:`DISCIPLINES`)."""
    if not _offers(spot, sport):
        return False
    if discipline == "foil":
        return variant_is_offered(spot, "foil")
    if discipline == "wave":
        water = set(getattr(spot, "water_character", None) or [])
        style = set(getattr(spot, "style", None) or [])
        return bool(water & _WAVE_WATER or style & _WAVE_STYLE)
    variant = _BASE_VARIANT.get(f"{sport}:{discipline}")
    return variant_is_offered(spot, variant) if variant else False


def matching_sports(
    spot: Any, sports: list[str], disciplines: dict[str, list[str]]
) -> list[str]:
    """The chosen sports this spot qualifies for (all of its sports when none chosen)."""
    if not sports:
        return [s for s in (getattr(spot, "sports", None) or []) if s in SEARCH_SPORTS][:1]
    out = []
    for sport in sports:
        picked = disciplines.get(sport) or []
        if not _offers(spot, sport):
            continue
        if picked and not any(discipline_matches(spot, sport, d) for d in picked):
            continue
        out.append(sport)
    return out


# --- query ------------------------------------------------------------------

def _candidates(
    db: Session, sports: list[str], levels: list[str], waters: list[str]
) -> list[Any]:
    from app.models import Spot
    from app.public_catalog import PUBLISHED

    stmt = select(Spot).where(Spot.status == PUBLISHED).options(undefer(Spot.climatology))
    if sports:
        stmt = stmt.where(Spot.sports.overlap(sports))
    if levels:
        stmt = stmt.where(Spot.level.overlap([k for lv in levels for k in LEVEL_KEYS[lv]]))
    if waters:
        stmt = stmt.where(
            Spot.water_character.overlap([k for w in waters for k in WATER_KEYS[w]])
        )
    return list(db.scalars(stmt).all())


def discover(
    *,
    db: Session,
    sports: list[str] | None = None,
    disciplines: dict[str, list[str]] | None = None,
    levels: list[str] | None = None,
    waters: list[str] | None = None,
    months: list[int] | None = None,
    week_range: tuple[int, int] | None = None,
    stay_weeks: int | None = None,
    limit: int = 24,
) -> dict:
    """Rank the catalogue for an „Entdecken“ selection (see module doc)."""
    sports = list(sports or [])
    disciplines = disciplines or {}
    weeks = window_weeks(months, week_range)
    params: dict[str, dict] = {}

    ranked: list[dict] = []
    for spot in _candidates(db, sports, list(levels or []), list(waters or [])):
        best: dict | None = None
        for sport in matching_sports(spot, sports, disciplines):
            if sport not in params:
                params[sport] = get_params(sport, db)
            p = params[sport]
            threshold = p.get("week_good_threshold", WEEK_GOOD_THRESHOLD)
            scores = spot_week_scores(spot, sport, {"sport": sport}, p, db)
            if stay_weeks:
                run, cov, inten = best_run(scores, weeks, stay_weeks, threshold)
            else:
                run = []
                cov, inten = coverage_intensity(scores, weeks, threshold)
            if best is None or (cov, inten) > (best["cov"], best["inten"]):
                best = {"cov": cov, "inten": inten, "run": run, "sport": sport}
        if best is not None:
            ranked.append({"spot": spot, **best})

    ranked.sort(key=lambda r: (-r["cov"], -r["inten"], getattr(r["spot"], "name", "") or ""))
    out = []
    for row in ranked[:limit]:
        item = {**spot_brief(row["spot"]), "sport": row["sport"]}
        if row["run"]:
            item["best_weeks"] = [row["run"][0], row["run"][-1]]
        out.append(item)
    return {
        "stay_weeks": stay_weeks,
        "total": len(ranked),
        "spots": out,
    }
