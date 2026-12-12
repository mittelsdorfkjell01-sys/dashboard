"""Shared Cache-Control for public, near-static GET endpoints.

These responses (the spot list/record, the region list/record) change only when
an admin edits data. Tagging them with ``s-maxage`` lets Vercel's edge CDN serve
them without invoking the Python function or waking Neon — so a first page open
(e.g. the landing's "aktuelle Top Spots") isn't blocked on a cold start.

``stale-while-revalidate`` hides the cold revalidation entirely: once the fresh
window lapses the edge returns the slightly stale copy instantly and refreshes in
the background, so no visitor ever waits on the cold function.

Only used on the public read path. Live and forecast use shorter dedicated
windows, and the /admin* write endpoints never set these headers.
"""

from datetime import datetime

from fastapi import Response

# Editorial spot and region data can contain access restrictions and hazards.
# Bound the complete fresh + stale edge lifetime to six minutes so a curator's
# correction becomes visible quickly even without a provider-specific purge.
# Immutable/version-addressed map data and daily rankings have their own,
# deliberately longer policies below.
PUBLIC_CACHE_CONTROL = (
    "public, max-age=60, s-maxage=300, stale-while-revalidate=60"
)

# The landing catalogue is the first useful data on the public start page and
# is identical for every visitor. The edge treats it as fresh for five minutes
# and may then serve the last copy for up to a day while it revalidates in the
# background (or while the function fails). On a quiet site the old 60 s stale
# window had almost always lapsed, so a new visitor waited for a cold Python
# start (~3-4 s). Decided 2026-12-11: a landing list up to a day old is
# acceptable; spot detail pages keep the six-minute PUBLIC_CACHE_CONTROL bound,
# so hazards and access notes there stay current.
LANDING_CACHE_CONTROL = "public, max-age=300"
LANDING_CDN_CACHE_CONTROL = (
    "public, s-maxage=300, stale-while-revalidate=86400, stale-if-error=86400"
)

# The featured ranking is deliberately stable for a UTC day. Keep it at the
# edge for six hours and allow yesterday's result while Vercel refreshes it in
# the background. That removes repeated serverless cold starts from the landing
# path without making ordinary edited spot/region responses stale for hours.
TOP_SPOTS_CACHE_CONTROL = (
    "public, max-age=300, s-maxage=21600, stale-while-revalidate=86400"
)

# The catalogue token signals changes; the list itself still reads current rows.
CATALOG_VERSION_CACHE_CONTROL = (
    "public, max-age=15, s-maxage=60, stale-while-revalidate=60"
)

# Current conditions may be shared for five minutes.
LIVE_CACHE_CONTROL = (
    "public, max-age=60, s-maxage=300, stale-while-revalidate=300"
)

RECOMMENDATIONS_CACHE_CONTROL = (
    "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400, "
    "stale-if-error=86400"
)
RECOMMENDATIONS_CDN_CACHE_CONTROL = (
    "public, max-age=3600, stale-while-revalidate=86400, stale-if-error=86400"
)
PRIVATE_RECOMMENDATIONS_CACHE_CONTROL = "private, no-store"


def _vary(response: Response, value: str) -> None:
    current = [item.strip() for item in response.headers.get("Vary", "").split(",") if item.strip()]
    if value.lower() not in {item.lower() for item in current}:
        current.append(value)
    response.headers["Vary"] = ", ".join(current)


def set_public_cache(response: Response) -> None:
    """Cache editable public content with a tightly bounded stale window."""
    response.headers["Cache-Control"] = PUBLIC_CACHE_CONTROL


def set_landing_cache(response: Response) -> None:
    """Serve the shared landing catalogue without exposing origin cold starts."""
    response.headers["Cache-Control"] = LANDING_CACHE_CONTROL
    response.headers["CDN-Cache-Control"] = LANDING_CDN_CACHE_CONTROL
    response.headers["Vercel-CDN-Cache-Control"] = LANDING_CDN_CACHE_CONTROL


def set_top_spots_cache(response: Response) -> None:
    """Cache the daily featured ranking more aggressively than edited content."""
    response.headers["Cache-Control"] = TOP_SPOTS_CACHE_CONTROL


def set_catalog_version_cache(response: Response) -> None:
    """Briefly edge-cache the public map's inexpensive change token."""
    response.headers["Cache-Control"] = CATALOG_VERSION_CACHE_CONTROL


def set_live_cache(response: Response) -> None:
    """Edge-cache assembled current conditions for five minutes."""
    response.headers["Cache-Control"] = LIVE_CACHE_CONTROL


def set_forecast_cache(
    response: Response, *, valid_until: datetime | None, stale: bool, now: datetime
) -> None:
    """Keep HTTP freshness within the published snapshot's remaining lifetime."""
    remaining = int((valid_until - now).total_seconds()) if valid_until else 0
    response.headers["Cache-Control"] = (
        f"public, max-age={min(300, remaining)}, s-maxage={min(1800, remaining)}, must-revalidate"
        if not stale and remaining > 0
        else "no-store"
    )


def set_recommendation_cache(response: Response, *, private: bool) -> None:
    """Separate signed-in responses while sharing the average-rider variant."""
    if private:
        response.headers["Cache-Control"] = PRIVATE_RECOMMENDATIONS_CACHE_CONTROL
        return
    response.headers["Cache-Control"] = RECOMMENDATIONS_CACHE_CONTROL
    # Targeted headers keep the complete anonymous response at Vercel's nearest
    # PoP while leaving the browser on the short five-minute freshness window.
    # CDN-Cache-Control also documents the intended policy for any future proxy.
    response.headers["CDN-Cache-Control"] = RECOMMENDATIONS_CDN_CACHE_CONTROL
    response.headers["Vercel-CDN-Cache-Control"] = RECOMMENDATIONS_CDN_CACHE_CONTROL
