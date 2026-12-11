"""Shared admin constants.

Also the **single source of truth** for the controlled category vocabularies
(``LEVELS``, ``WATER_CHARACTERS``, ``STYLES``, ``FACILITY_KINDS``). Enum keys are
English/machine-readable and stable; German display labels live only in the
frontend (``frontend/src/lib/labels.ts``). Anything that needs to validate one of
these axes imports from here rather than keeping its own copy.
"""

from __future__ import annotations

import math
from typing import Any, Iterable

# Sentinel a curator sets when a field genuinely does not apply; it counts as
# *fulfilled* for readiness (an explicit "not applicable", not a missing value).
NA = "n/a"

# Spot lifecycle. The column keeps the project's English vocabulary; "entwurf" and
# "live" in the prompt map to these.
STATUS_DRAFT = "draft"       # entwurf
STATUS_LIVE = "published"    # live
STATUS_ARCHIVED = "archived"


# --- controlled category vocabularies (single source of truth) -------------

# Rider level (ordered — low → high; ``similarity.character`` relies on order).
LEVELS: tuple[str, ...] = ("beginner", "advanced", "expert", "competition")

# Seabed / launch-ground composition. ``mixed`` is retained for historical
# records that did not identify the concrete components; it is mutually
# exclusive with concrete values when writing new data.
BOTTOM_TYPES: tuple[str, ...] = ("sand", "rock", "reef", "mixed")

# Water character ("Wasserart") — distinct from ``water_type`` (ocean/sea/lake).
WATER_CHARACTERS: tuple[str, ...] = (
    "flach", "chop", "welle_klein", "welle_gross", "tiefes_wasser",
)

# Water type ("Wassertyp") — the body of water. Previously a free-text column;
# now a controlled multi-select so the admin chips and validation agree.
WATER_TYPES: tuple[str, ...] = ("ocean", "sea", "lake", "lagoon")

# Meteorological direction the wind comes *from*. Sixteen points preserve the
# precision commonly used by spot guides while remaining a controlled,
# touch-friendly multi-select in the admin editor.
WIND_DIRECTIONS: tuple[str, ...] = (
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
)

# Riding style ("Fahrstil") — multi-select.
STYLES: tuple[str, ...] = (
    "freeride",
    "freestyle",
    "big_air",
    "wave_riding",
    "wavekite",
)

# Facility kinds shown on the public spot page and maintained in the dashboard.
FACILITY_KINDS: tuple[str, ...] = (
    "parking",
    "shower",
    "toilet",
    "changing",
    "food",
    "school",
)

# Sports offered by a spot / attached to a rating. Wavekite is a riding style,
# derived from a spot supporting both kitesurfing and surfing.
SPORTS: tuple[str, ...] = ("kitesurf", "windsurf", "wing", "surf")

# --- sport variants (base disciplines + foil) -------------------------------
# A *variant* is a selectable discipline, keyed ``"<sport>:<slug>"`` when it
# belongs to one parent sport. Only wind- and kitesurfing split that way, and
# their base variant (``:fin`` / ``:classic``) carries the historical, proven
# suitability.
SPORT_VARIANTS: dict[str, tuple[str, ...]] = {
    "windsurf": ("windsurf:fin",),
    "kitesurf": ("kitesurf:classic",),
}
# The proven base variant a sport's existing listing implies (migration seed).
SPORT_BASE_VARIANT: dict[str, str] = {
    "windsurf": "windsurf:fin",
    "kitesurf": "kitesurf:classic",
}
# Foil is ONE category, not one per sport. What a foil needs from a place —
# depth under the board, a launch deep enough to get going, a wind window that
# suits a much faster craft — is a property of the water, not of whether the
# rider holds a sail or a bar. Two keys per spot asked editors the same question
# twice and let a page claim "Windfoil ungeprüft, Kitefoil geeignet" about one
# sandbank. It never inherits suitability from any sport: a spot proven for fin
# windsurfing says nothing about whether a foil clears the bottom there.
FOIL_VARIANT: str = "foil"
# The sports whose riders this category concerns. ``wing`` is its own sport
# (Wingfoilen is always foiled) and ``surf`` is deliberately left out — Surf-Foil
# is not silently folded in here.
FOIL_SPORTS: tuple[str, ...] = ("windsurf", "kitesurf")
VARIANT_KEYS: tuple[str, ...] = (
    *(key for keys in SPORT_VARIANTS.values() for key in keys),
    FOIL_VARIANT,
)

# Per-spot, per-variant suitability. A missing entry means ``unbekannt`` (never
# a positive recommendation); ``unbekannt`` is stored explicitly only when an
# editor wants to record "looked at, still unknown".
SUITABILITY: tuple[str, ...] = ("geeignet", "eingeschraenkt", "ungeeignet", "unbekannt")
# Suitability values that make a variant show up as an offered/searchable option.
SUITABILITY_OFFERED: tuple[str, ...] = ("geeignet", "eingeschraenkt")

# Free-text fields inside a variant-condition block (stripped, ``n/a`` allowed).
_VARIANT_TEXT_FIELDS: tuple[str, ...] = (
    "tide", "entry", "launch_area", "hazards", "local_rules", "notes",
)

# --- UGC / moderation vocabularies (Sprint C) ------------------------------
# Rating/tip visibility after post-moderation.
MODERATION_STATUS: tuple[str, ...] = ("pending", "published", "rejected", "hidden")
# User image role and its lifecycle.
IMAGE_KIND: tuple[str, ...] = ("gallery", "hero_candidate")
IMAGE_STATUS: tuple[str, ...] = (
    "pending", "approved", "published_hero", "rejected", "removed",
)
# Why a user reported an image.
REPORT_REASON: tuple[str, ...] = ("copyright", "inappropriate", "wrong_spot", "other")
# New-spot proposal lifecycle.
SUBMISSION_STATUS: tuple[str, ...] = ("pending", "approved", "rejected", "merged")
# Images visible in the public gallery.
VISIBLE_IMAGE_STATUS: tuple[str, ...] = ("approved", "published_hero")


def is_na(value) -> bool:
    return isinstance(value, str) and value.strip().lower() == NA


def validate_sport(value: str) -> str:
    """A single sport key. Else ``ValueError``."""
    if value not in SPORTS:
        raise ValueError(f"invalid sport {value!r}; allowed: {list(SPORTS)}")
    return value


def validate_sports(values: Iterable[str] | None) -> list[str]:
    """Normalise a list of real sports (Wavekite is deliberately not one)."""
    return _validate_multi(values, SPORTS, "sports")


def validate_skill_level(value: str) -> str:
    """A single skill level (beginner, advanced or expert). Else ``ValueError``."""
    if value not in LEVELS:
        raise ValueError(f"invalid skill_level {value!r}; allowed: {list(LEVELS)}")
    return value


# --- enum validation -------------------------------------------------------

def validate_level(value: str | None) -> str | None:
    """A single ``level`` key, ``"n/a"``, or ``None`` (unknown). Else ``ValueError``."""
    if value is None or is_na(value):
        return value
    if value not in LEVELS:
        raise ValueError(f"invalid level {value!r}; allowed: {list(LEVELS)}")
    return value


def validate_water_character(value: str | None) -> str | None:
    """A single ``water_character`` key, ``"n/a"``, or ``None``. Else ``ValueError``."""
    if value is None or is_na(value):
        return value
    if value not in WATER_CHARACTERS:
        raise ValueError(
            f"invalid water_character {value!r}; allowed: {list(WATER_CHARACTERS)}"
        )
    return value


def _validate_multi(
    values: Iterable[str] | None, vocab: tuple[str, ...], axis: str
) -> list[str]:
    """Normalise a controlled multi-select: unique, order-preserved, all valid
    keys (the ``n/a`` sentinel is allowed as an explicit "not applicable")."""
    if not values:
        return []
    if isinstance(values, str):
        raise ValueError(f"{axis} must be a list of keys, not a string")
    out: list[str] = []
    for v in values:
        if not is_na(v) and v not in vocab:
            raise ValueError(f"invalid {axis} {v!r}; allowed: {list(vocab)}")
        if v not in out:
            out.append(v)
    return out


def validate_styles(values: Iterable[str] | None) -> list[str]:
    """Normalise a ``style`` multi-select: unique, order-preserved, all valid keys."""
    return _validate_multi(values, STYLES, "style")


def synchronize_wavekite_style(
    sports: Iterable[str] | None, styles: Iterable[str] | None
) -> tuple[list[str], list[str]]:
    """Keep the derived Wavekite style in lockstep with kitesurf + surf."""
    clean_sports = validate_sports(sports)
    clean_styles = [style for style in validate_styles(styles) if style != "wavekite"]
    if "kitesurf" in clean_sports and "surf" in clean_sports:
        clean_styles.append("wavekite")
    return clean_sports, clean_styles


def validate_levels(values: Iterable[str] | None) -> list[str]:
    """Normalise a ``level`` multi-select (three levels, or ``n/a``)."""
    return _validate_multi(values, LEVELS, "level")


def validate_bottom_types(values: Iterable[str] | None) -> list[str]:
    """Normalise the controlled ``bottom_type`` multi-select."""
    cleaned = _validate_multi(values, BOTTOM_TYPES, "bottom_type")
    if "mixed" in cleaned and len(cleaned) > 1:
        raise ValueError("bottom_type 'mixed' cannot be combined with concrete values")
    return cleaned


def validate_water_characters(values: Iterable[str] | None) -> list[str]:
    """Normalise a ``water_character`` multi-select."""
    return _validate_multi(values, WATER_CHARACTERS, "water_character")


def validate_water_types(values: Iterable[str] | None) -> list[str]:
    """Normalise a ``water_type`` multi-select (ocean/sea/lake/lagoon, or ``n/a``)."""
    return _validate_multi(values, WATER_TYPES, "water_type")


def validate_best_wind_directions(values: Iterable[str] | None) -> list[str]:
    """Normalise researched best wind directions (meteorological ``from``)."""
    return _validate_multi(values, WIND_DIRECTIONS, "best_wind_directions")


SAFETY_NOTICE_KEYS = ("safety_notice", "safety_notice_en")
# Editorial keys a ``None`` value removes instead of storing.
CLEARABLE_EDITORIAL_KEYS = SAFETY_NOTICE_KEYS


def validate_editorial(value: dict | None) -> dict | None:
    """Validate typed editorial fields while preserving the open metadata blob."""
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("editorial must be an object")
    cleaned = dict(value)
    offshore = cleaned.get("beginner_offshore_ok")
    if offshore is not None and not isinstance(offshore, bool):
        raise ValueError("editorial.beginner_offshore_ok must be a boolean")
    # German is the source text; ``*_en`` carries the English version of the
    # same content (see the editorial content guidance). Both safety fields share
    # one normalisation so neither language can drift into a longer format.
    for key in SAFETY_NOTICE_KEYS:
        if key not in cleaned:
            continue
        notice = cleaned[key]
        if notice is not None and not isinstance(notice, str):
            raise ValueError(f"editorial.{key} must be a string or null")
        if isinstance(notice, str):
            notice = " ".join(notice.split())
            if len(notice) > 2_000:
                raise ValueError(f"editorial.{key} must be at most 2000 characters")
            cleaned[key] = notice or None
    if "description_en" in cleaned:
        text = cleaned["description_en"]
        if text is not None and not isinstance(text, str):
            raise ValueError("editorial.description_en must be a string or null")
        if isinstance(text, str):
            cleaned["description_en"] = text.strip() or None
    # Legacy rows may still contain this retired field, but new writes must not
    # restore it through the open editorial metadata object.
    cleaned.pop("classification_reason", None)
    tide = cleaned.get("tide")
    if isinstance(tide, dict) and tide.get("window") is not None:
        window = tide["window"]
        valid_window = (
            isinstance(window, (list, tuple))
            and len(window) == 2
            and all(
                isinstance(item, (int, float))
                and not isinstance(item, bool)
                and math.isfinite(float(item))
                for item in window
            )
            and 0.0 <= float(window[0]) <= float(window[1]) <= 1.0
        )
        if not valid_window:
            raise ValueError("editorial.tide.window must be a normalized [0, 1] range")
    return cleaned


# --- sport-variant helpers -------------------------------------------------

def parent_sport(variant_key: str) -> str:
    """The parent sport of a variant key (``"windsurf:fin"`` -> ``"windsurf"``).

    A bare sport key is returned unchanged, so callers can treat sports and
    variants uniformly. ``"foil"`` has no parent sport and is returned as
    itself — callers that mean "which sport's rules apply" must check for it
    (see :data:`FOIL_VARIANT`), because no sport's rules do.
    """
    return variant_key.split(":", 1)[0]


def _validate_wind_directions(value: Any) -> list[list[float]]:
    """Validate a list of ``[from, to]`` degree windows (0..360)."""
    if value is None:
        return []
    if not isinstance(value, (list, tuple)):
        raise ValueError("wind_directions must be a list of [from, to] pairs")
    windows: list[list[float]] = []
    for pair in value:
        if (
            not isinstance(pair, (list, tuple))
            or len(pair) != 2
            or not all(isinstance(v, (int, float)) for v in pair)
        ):
            raise ValueError("each wind direction window must be a [from, to] pair")
        a, b = float(pair[0]), float(pair[1])
        if not (0 <= a <= 360 and 0 <= b <= 360):
            raise ValueError("wind direction degrees must be within 0..360")
        windows.append([a, b])
    return windows


def _validate_variant_block(key: str, spec: Any) -> dict:
    """Validate one variant-condition block. See :data:`SPORT_VARIANTS`."""
    if not isinstance(spec, dict):
        raise ValueError(f"variant {key!r} must be an object")
    out: dict[str, Any] = {}
    suitability = spec.get("suitability")
    if suitability is not None:
        if suitability not in SUITABILITY:
            raise ValueError(
                f"invalid suitability {suitability!r} for {key!r}; "
                f"allowed: {list(SUITABILITY)}"
            )
        out["suitability"] = suitability
    if "wind_directions" in spec:
        windows = _validate_wind_directions(spec.get("wind_directions"))
        if windows:
            out["wind_directions"] = windows
    depth = spec.get("usable_depth_m")
    if depth is not None and not is_na(depth):
        if not isinstance(depth, (int, float)) or depth < 0:
            raise ValueError(f"usable_depth_m for {key!r} must be a non-negative number")
        out["usable_depth_m"] = float(depth)
    elif is_na(depth):
        out["usable_depth_m"] = NA
    if "level" in spec:
        out["level"] = _validate_multi(spec.get("level"), LEVELS, f"{key} level")
    if "discipline" in spec:
        out["discipline"] = _validate_multi(spec.get("discipline"), STYLES, f"{key} discipline")
    for field in _VARIANT_TEXT_FIELDS:
        if field not in spec:
            continue
        text = spec.get(field)
        if text is None:
            continue
        if not isinstance(text, str):
            raise ValueError(f"variant {key!r} field {field!r} must be a string")
        text = text.strip()
        if text:
            out[field] = text
    return out


def validate_variant_conditions(value: dict | None) -> dict | None:
    """Validate the ``variant_conditions`` JSONB blob.

    Structure is ``{variant_key: {suitability, wind_directions, usable_depth_m,
    tide, entry, launch_area, hazards, local_rules, level, discipline, notes}}``.
    Only known variant keys are allowed; a *missing* variant means ``unbekannt``
    (never a positive recommendation), so we never inject defaults. Empty blocks
    are dropped; ``None``/empty stays ``None``.
    """
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("variant_conditions must be an object")
    cleaned: dict[str, dict] = {}
    for key, spec in value.items():
        if key not in VARIANT_KEYS:
            raise ValueError(
                f"invalid variant {key!r}; allowed: {list(VARIANT_KEYS)}"
            )
        block = _validate_variant_block(key, spec)
        if block:
            cleaned[key] = block
    return cleaned or None


def variant_suitability(variant_conditions: dict | None, variant_key: str) -> str:
    """Effective suitability for a variant — the stored value, else ``unbekannt``."""
    if isinstance(variant_conditions, dict):
        block = variant_conditions.get(variant_key)
        if isinstance(block, dict) and block.get("suitability") in SUITABILITY:
            return block["suitability"]
    return "unbekannt"


def offered_variants(variant_conditions: dict | None) -> list[str]:
    """Variant keys a spot actually offers (suitability geeignet/eingeschraenkt)."""
    if not isinstance(variant_conditions, dict):
        return []
    return [
        key
        for key in VARIANT_KEYS
        if variant_suitability(variant_conditions, key) in SUITABILITY_OFFERED
    ]


def variant_consistency_warnings(
    sports: Iterable[str] | None,
    variant_conditions: dict | None,
    *,
    water_character: Iterable[str] | None = None,
    level: Iterable[str] | None = None,
) -> list[str]:
    """Non-blocking editorial warnings about contradictory variant data.

    Surfaces (never blocks): a foil variant marked usable while the spot reads as
    flat/shallow with no usable depth recorded; a competition level claimed for a
    sport/variant that is not itself proven ``geeignet``.
    """
    warnings: list[str] = []
    conditions = variant_conditions if isinstance(variant_conditions, dict) else {}
    chars = set(water_character or [])
    shallow_place = bool(chars & {"flach"})
    if set(sports or []) & set(FOIL_SPORTS):
        block = conditions.get(FOIL_VARIANT)
        if variant_suitability(conditions, FOIL_VARIANT) in SUITABILITY_OFFERED:
            depth = (block or {}).get("usable_depth_m")
            has_depth = isinstance(depth, (int, float))
            if shallow_place and not has_depth:
                warnings.append(
                    f"{FOIL_VARIANT}: als nutzbar markiert, aber der Ort gilt als "
                    f"Flachwasser und es ist keine nutzbare Tiefe erfasst — Foils "
                    f"brauchen mehr Tiefe als ein flacher Einstieg bietet."
                )
    # Competition status must attach to a proven discipline. If a variant claims
    # a competition level while its suitability isn't 'geeignet', flag it.
    for key, block in (conditions or {}).items():
        if not isinstance(block, dict):
            continue
        if "competition" in (block.get("level") or []) and block.get("suitability") != "geeignet":
            warnings.append(
                f"{key}: Wettkampf-Level gesetzt, aber die Eignung ist nicht "
                f"'geeignet' — Wettkampf-/Weltklasse-Status nur für belegte "
                f"Disziplinen vergeben."
            )
    return warnings


def validate_facilities(value: dict | None) -> dict | None:
    """Validate the ``facilities`` JSONB blob.

    Structure is ``{kind: {"available": bool, "note"?: str}}``. Only the six
    known kinds are allowed; a *missing* kind means "unknown" (shown as its own
    dimmed, non-strikethrough state on the spot page — distinct from
    ``available: false``, which is a demonstrable "not here"), so we never
    inject defaults. ``None``/empty stays ``None``.
    """
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("facilities must be an object")
    cleaned: dict[str, dict] = {}
    for kind, spec in value.items():
        if kind not in FACILITY_KINDS:
            raise ValueError(
                f"invalid facility {kind!r}; allowed: {list(FACILITY_KINDS)}"
            )
        if not isinstance(spec, dict) or "available" not in spec:
            raise ValueError(f"facility {kind!r} needs an 'available' boolean")
        entry: dict = {"available": bool(spec["available"])}
        note = spec.get("note")
        if note is not None:
            if not isinstance(note, str):
                raise ValueError(f"facility {kind!r} note must be a string")
            note = note.strip()
            if note:
                entry["note"] = note
        cleaned[kind] = entry
    return cleaned or None
