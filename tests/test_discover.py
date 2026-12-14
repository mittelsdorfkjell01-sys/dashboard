"""Pure tests for „Entdecken“: week runs, the best stay window, disciplines."""

from __future__ import annotations

from app.search.discover import (
    _runs,
    best_run,
    discipline_matches,
    matching_sports,
    window_weeks,
)
from tests.search_helpers import make_spot


def _scores(good: set[int]) -> list[float]:
    return [1.0 if w in good else 0.0 for w in range(1, 53)]


def test_runs_split_gaps_and_join_the_turn_of_the_year():
    assert _runs([3, 4, 5, 9, 10]) == [[3, 4, 5], [9, 10]]
    assert _runs([1, 2, 51, 52]) == [[51, 52, 1, 2]]


def test_window_weeks_prefers_exact_range_then_months_then_year():
    assert window_weeks([7], (10, 12)) == [10, 11, 12]
    assert all(27 <= w <= 31 for w in window_weeks([7], None))
    assert window_weeks(None, None) == list(range(1, 53))


def test_best_run_finds_the_best_fortnight_inside_the_months():
    weeks = window_weeks([5, 6, 7], None)  # May–July
    run, coverage, _ = best_run(_scores({24, 25}), weeks, 2, 0.5)
    assert run == [24, 25]
    assert coverage == 1.0


def test_best_run_takes_a_short_stretch_whole():
    run, coverage, _ = best_run(_scores({10}), [10], 3, 0.5)
    assert run == [10]
    assert coverage == 1.0


def test_best_run_ties_keep_the_earlier_window():
    run, _, _ = best_run(_scores(set()), [5, 6, 7, 8], 2, 0.5)
    assert run == [5, 6]


def _spot(**kw):
    spot = make_spot("Test", 54.4, 10.2, kw.pop("sports", ["kitesurf"]))
    for key, value in kw.items():
        setattr(spot, key, value)
    return spot


def test_wave_needs_wavy_water_or_a_wave_style():
    assert discipline_matches(_spot(water_character=["welle_klein"]), "kitesurf", "wave")
    assert discipline_matches(_spot(style=["wavekite"]), "kitesurf", "wave")
    assert not discipline_matches(_spot(water_character=["flach"]), "kitesurf", "wave")


def test_foil_and_base_disciplines_follow_variant_suitability():
    ok = {"suitability": "geeignet"}
    spot = _spot(variant_conditions={"foil": ok, "kitesurf:classic": ok})
    assert discipline_matches(spot, "kitesurf", "foil")
    assert discipline_matches(spot, "kitesurf", "twintip")
    assert not discipline_matches(_spot(variant_conditions={}), "kitesurf", "foil")


def test_a_discipline_never_matches_a_sport_the_spot_lacks():
    spot = _spot(sports=["surf"], water_character=["welle_gross"])
    assert not discipline_matches(spot, "windsurf", "wave")


def test_matching_sports_any_sport_and_disciplines_per_sport():
    spot = _spot(sports=["kitesurf", "windsurf"], water_character=["flach"])
    assert matching_sports(spot, ["kitesurf", "windsurf"], {}) == ["kitesurf", "windsurf"]
    # Kite wave is not offered here; windsurf without disciplines still is.
    assert matching_sports(spot, ["kitesurf", "windsurf"], {"kitesurf": ["wave"]}) == ["windsurf"]
    assert matching_sports(spot, ["surf"], {}) == []
