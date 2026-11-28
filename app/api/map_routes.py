"""Public, cache-backed travel times for the spot locator map."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from app.api.map_pois import get_poi_cache
from app.community.ratelimit import RateLimiter, enforce, get_rate_limiter
from app.config import get_settings
from app.live.cache import Cache
from app.map_pois import _distance_m
from app.map_routes import ROUTE_MODES, RouteClient, RouteMode, RouteProviderError, get_route_client

router = APIRouter(prefix="/map", tags=["map"])

# Beyond these straight-line distances a mode is not offered: nobody walks to
# a spot 60 km away, and a free daily quota is better spent on real choices.
MAX_STRAIGHT_KM: dict[RouteMode, float] = {"car": 1_500.0, "bike": 120.0, "foot": 25.0}


class RouteLeg(BaseModel):
    mode: RouteMode
    distance_m: int = Field(ge=0)
    duration_s: int = Field(ge=0)


class MapRouteResponse(BaseModel):
    # False when routing is not configured or today's free quota is used up:
    # the map then only hands the route to the rider's maps app.
    available: bool
    legs: list[RouteLeg] = Field(default_factory=list)
    source: str = "openrouteservice"
    attribution: str = "© openrouteservice.org by HeiGIT · Kartendaten © OpenStreetMap-Mitwirkende"


def _straight_km(lat_a: float, lon_a: float, lat_b: float, lon_b: float) -> float:
    return _distance_m(lat_a, lon_a, lat_b, lon_b) / 1000


@router.get("/route", response_model=MapRouteResponse)
def map_route(
    request: Request,
    response: Response,
    from_lat: float = Query(ge=-90, le=90),
    from_lon: float = Query(ge=-180, le=180),
    to_lat: float = Query(ge=-90, le=90),
    to_lon: float = Query(ge=-180, le=180),
    cache: Cache = Depends(get_poi_cache),
    client: RouteClient | None = Depends(get_route_client),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> MapRouteResponse:
    response.headers["Cache-Control"] = "private, max-age=3600"
    if client is None:
        return MapRouteResponse(available=False)
    enforce(limiter, request, "map-route", limit=40, window=3_600)
    settings = get_settings()
    # The rider's start never leaves the server more precisely than ~100 m.
    origin = (round(from_lat, 3), round(from_lon, 3))
    destination = (round(to_lat, 4), round(to_lon, 4))
    straight = _straight_km(*origin, *destination)
    legs: list[RouteLeg] = []
    budget_key = f"route-budget:{datetime.now(timezone.utc):%Y-%m-%d}"
    for mode in ROUTE_MODES:
        if straight > MAX_STRAIGHT_KM[mode]:
            continue
        key = f"route:v1:{mode}:{origin[0]}:{origin[1]}:{destination[0]}:{destination[1]}"
        cached = cache.get(key)
        if cached is None:
            used = int(cache.get(budget_key) or 0)
            if used >= settings.route_daily_budget:
                # Today's free quota is spent: say so honestly, no partial guess.
                return MapRouteResponse(available=False, legs=legs)
            try:
                result = client.route(mode, origin, destination)
            except RouteProviderError as exc:
                if legs:
                    break
                raise HTTPException(
                    status_code=503,
                    detail="Fahrzeiten sind gerade nicht verfügbar.",
                    headers={"Retry-After": "60", "Cache-Control": "no-store"},
                ) from exc
            cache.set(budget_key, used + 1, 2 * 86_400)
            cached = result or {}
            cache.set(key, cached, settings.route_cache_ttl_seconds)
        if cached:
            legs.append(RouteLeg(mode=mode, distance_m=round(cached["distance_m"]), duration_s=round(cached["duration_s"])))
    return MapRouteResponse(available=True, legs=legs)
