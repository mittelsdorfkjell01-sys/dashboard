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
# is identical for every visitor. Keep editorial freshness bounded to the same
# five-minute edge window as other public spot data, but retain a last-known-
# good copy for background revalidation. This prevents a dormant Vercel
# function/DB connection from becoming a visitor's four-second loading state.
LANDING_CACHE_CONTROL = "public, max-age=300"
LANDING_CDN_CACHE_CONTROL = (
    "public, s-maxage=300, stale-while-revalidate=604800, "
    "stale-if-error=604800"
)

# The featured ranking is deliberately stable for a UTC day. Keep it at the
# edge for six hours and allow yesterday's result while Vercel refreshes it in
# the background. That removes repeated serverless cold starts from the landing
# path without making ordinary edited spot/region responses stale for hours.
TOP_SPOTS_CACHE_CONTROL = (
    "public, max-age=300, s-maxage=21600, stale-while-revalidate=86400"
)

# The public map attaches the catalogue version (count + latest updated_at) to
# its spot-list URL.  A versioned URL is immutable: an editorial change produces
# a different URL, so the old response can safely stay at the edge for a day.
# The cheap version token itself is cached only briefly, bounding publication
# delay while preventing every open map tab from querying Postgres each minute.
MAP_CATALOG_CACHE_CONTROL = (
    "public, max-age=60, s-maxage=86400, stale-while-revalidate=604800"
)
CATALOG_VERSION_CACHE_CONTROL = (
    "public, max-age=15, s-maxage=60, stale-while-revalidate=60"
)

# Current conditions may be shared for five minutes. Forecast snapshots are
# published every three hours; browsers revalidate earlier while the edge can
# absorb repeated visits for 30 minutes and serve stale during a DB incident.
LIVE_CACHE_CONTROL = (
    "public, max-age=60, s-maxage=300, stale-while-revalidate=300"
)
FORECAST_CACHE_CONTROL = (
    "public, max-age=300, s-maxage=1800, stale-while-revalidate=10800"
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


def set_map_catalog_cache(response: Response) -> None:
    """Cache one immutable, version-addressed public map catalogue."""
    response.headers["Cache-Control"] = MAP_CATALOG_CACHE_CONTROL


def set_catalog_version_cache(response: Response) -> None:
    """Briefly edge-cache the public map's inexpensive change token."""
    response.headers["Cache-Control"] = CATALOG_VERSION_CACHE_CONTROL


def set_live_cache(response: Response) -> None:
    """Edge-cache assembled current conditions for five minutes."""
    response.headers["Cache-Control"] = LIVE_CACHE_CONTROL


def set_forecast_cache(response: Response) -> None:
    """Edge-cache one published forecast without changing its validity."""
    response.headers["Cache-Control"] = FORECAST_CACHE_CONTROL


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
