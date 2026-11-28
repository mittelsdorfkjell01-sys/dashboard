"""Travel distance and time from a rider's start to a spot (Spot-Info map).

Routes come from openrouteservice (HeiGIT), free Standard plan with an API
key kept on the server. Without a key the feature is simply off and the map
keeps handing the route to Apple/Google Maps. The rider's start is rounded to
~100 m before it leaves our server, and answers are cached, so a spot page
seen by many riders from the same town costs one upstream request.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Literal, Protocol

import httpx

from app.config import get_settings

RouteMode = Literal["car", "bike", "foot"]
ROUTE_MODES: tuple[RouteMode, ...] = ("car", "bike", "foot")
ORS_PROFILE: dict[RouteMode, str] = {
    "car": "driving-car",
    "bike": "cycling-regular",
    "foot": "foot-walking",
}


class RouteProviderError(RuntimeError):
    """The routing provider could not return a usable answer."""


class RouteClient(Protocol):
    def route(
        self, mode: RouteMode, origin: tuple[float, float], destination: tuple[float, float]
    ) -> dict[str, float] | None: ...


class OrsRouteClient:
    """openrouteservice directions; `origin`/`destination` are (lat, lon)."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str,
        user_agent: str,
        timeout_seconds: float,
        client: httpx.Client | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self.client = client or httpx.Client(
            headers={"User-Agent": user_agent, "Authorization": api_key, "Accept": "application/json"},
        )

    def route(
        self, mode: RouteMode, origin: tuple[float, float], destination: tuple[float, float]
    ) -> dict[str, float] | None:
        try:
            response = self.client.post(
                f"{self.base_url}/v2/directions/{ORS_PROFILE[mode]}",
                json={"coordinates": [[origin[1], origin[0]], [destination[1], destination[0]]]},
                timeout=self.timeout_seconds,
            )
        except httpx.HTTPError as exc:
            raise RouteProviderError("routing provider unreachable") from exc
        # 404 / 400 with "no route": a real answer (an island, a sea between).
        if response.status_code in (400, 404):
            return None
        if response.status_code >= 400:
            raise RouteProviderError(f"routing provider answered {response.status_code}")
        try:
            summary = response.json()["routes"][0]["summary"]
            return {"distance_m": float(summary["distance"]), "duration_s": float(summary["duration"])}
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise RouteProviderError("invalid routing response") from exc


@lru_cache(maxsize=1)
def default_route_client() -> RouteClient | None:
    settings = get_settings()
    if not settings.ors_api_key:
        return None
    return OrsRouteClient(
        api_key=settings.ors_api_key,
        base_url=settings.ors_base_url,
        user_agent=settings.osm_user_agent,
        timeout_seconds=settings.route_timeout_seconds,
    )


def get_route_client() -> RouteClient | None:
    return default_route_client()
