from fastapi import Response

from app.api._http_cache import (
    LANDING_CACHE_CONTROL,
    LANDING_CDN_CACHE_CONTROL,
    set_landing_cache,
)


def test_landing_cache_keeps_online_fallback_short():
    response = Response()

    set_landing_cache(response)

    assert response.headers["Cache-Control"] == LANDING_CACHE_CONTROL
    assert response.headers["CDN-Cache-Control"] == LANDING_CDN_CACHE_CONTROL
    assert response.headers["Vercel-CDN-Cache-Control"] == LANDING_CDN_CACHE_CONTROL
    assert "s-maxage=300" in LANDING_CDN_CACHE_CONTROL
    assert "stale-while-revalidate=60" in LANDING_CDN_CACHE_CONTROL
    assert "stale-if-error" not in LANDING_CDN_CACHE_CONTROL
