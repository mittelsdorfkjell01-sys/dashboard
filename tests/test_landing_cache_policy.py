from fastapi import Response

from app.api._http_cache import (
    LANDING_CACHE_CONTROL,
    LANDING_CDN_CACHE_CONTROL,
    set_landing_cache,
)


def test_landing_cache_never_waits_for_a_cold_function():
    response = Response()

    set_landing_cache(response)

    assert response.headers["Cache-Control"] == LANDING_CACHE_CONTROL
    assert response.headers["CDN-Cache-Control"] == LANDING_CDN_CACHE_CONTROL
    assert response.headers["Vercel-CDN-Cache-Control"] == LANDING_CDN_CACHE_CONTROL
    assert "s-maxage=300" in LANDING_CDN_CACHE_CONTROL
    # A day of stale-while-revalidate keeps the edge copy usable on a quiet
    # site, so no visitor waits for a cold Python start.
    assert "stale-while-revalidate=86400" in LANDING_CDN_CACHE_CONTROL
    assert "stale-if-error=86400" in LANDING_CDN_CACHE_CONTROL
    # The browser copy stays short; only the edge holds the stale fallback.
    assert "stale" not in LANDING_CACHE_CONTROL
