"""The landing hero has one height per breakpoint in two places (2026-12-24):
the React hero (`.landing-hero` in index.css) and the pre-React boot photo
(LANDING_HERO_MOBILE_HEIGHT / LANDING_HERO_DESKTOP_HEIGHT in
landingHeroSeed.ts). If they differ, the photo jumps when React takes over."""

import re
from pathlib import Path

import pytest

FRONTEND = Path(__file__).resolve().parents[1] / "frontend" / "src"


@pytest.mark.parametrize("name", ["LANDING_HERO_MOBILE_HEIGHT", "LANDING_HERO_DESKTOP_HEIGHT"])
def test_boot_photo_and_hero_share_the_height(name: str) -> None:
    seed = (FRONTEND / "lib" / "landingHeroSeed.ts").read_text(encoding="utf-8")
    match = re.search(rf'{name} =\s*"([^"]+)"', seed)
    assert match, f"{name} not found"
    css = (FRONTEND / "index.css").read_text(encoding="utf-8")
    assert f".landing-hero {{ min-height: {match.group(1)}; }}" in css
