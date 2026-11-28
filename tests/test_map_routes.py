import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.map_pois import get_poi_cache
from app.api.map_routes import router
from app.live.cache import InMemoryCache
from app.map_routes import OrsRouteClient, RouteProviderError, get_route_client


class FakeRouteClient:
    def __init__(self, error: Exception | None = None, missing: set[str] | None = None):
        self.error = error
        self.missing = missing or set()
        self.calls: list[tuple[str, tuple[float, float], tuple[float, float]]] = []

    def route(self, mode, origin, destination):
        self.calls.append((mode, origin, destination))
        if self.error:
            raise self.error
        if mode in self.missing:
            return None
        speed = {"car": 20.0, "bike": 5.0, "foot": 1.4}[mode]
        return {"distance_m": 12_345.6, "duration_s": 12_345.6 / speed}


def _app(fake, cache=None) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    shared = cache or InMemoryCache()
    app.dependency_overrides[get_route_client] = lambda: fake
    app.dependency_overrides[get_poi_cache] = lambda: shared
    return TestClient(app)


NEAR = {"from_lat": 54.3312, "from_lon": 10.1349, "to_lat": 54.41, "to_lon": 10.22}


def test_without_a_key_routing_is_off():
    client = _app(None)
    body = client.get("/map/route", params=NEAR).json()
    assert body == {"available": False, "legs": [], "source": "openrouteservice", "attribution": body["attribution"]}


def test_returns_car_bike_and_foot_and_rounds_the_start():
    fake = FakeRouteClient()
    body = _app(fake).get("/map/route", params=NEAR).json()
    assert body["available"] is True
    assert [leg["mode"] for leg in body["legs"]] == ["car", "bike", "foot"]
    assert body["legs"][0] == {"mode": "car", "distance_m": 12346, "duration_s": 617}
    # The start leaves the server at ~100 m precision only.
    assert {call[1] for call in fake.calls} == {(54.331, 10.135)}


def test_far_spots_skip_walking_and_cycling():
    fake = FakeRouteClient()
    far = {"from_lat": 48.137, "from_lon": 11.575, "to_lat": 54.41, "to_lon": 10.22}
    body = _app(fake).get("/map/route", params=far).json()
    assert [leg["mode"] for leg in body["legs"]] == ["car"]
    assert [call[0] for call in fake.calls] == ["car"]


def test_answers_are_cached_and_count_against_the_daily_budget():
    fake = FakeRouteClient()
    cache = InMemoryCache()
    client = _app(fake, cache)
    client.get("/map/route", params=NEAR)
    client.get("/map/route", params=NEAR)
    assert len(fake.calls) == 3


def test_a_mode_without_a_route_is_left_out():
    body = _app(FakeRouteClient(missing={"bike"})).get("/map/route", params=NEAR).json()
    assert [leg["mode"] for leg in body["legs"]] == ["car", "foot"]


def test_provider_failure_is_a_recoverable_503():
    response = _app(FakeRouteClient(error=RouteProviderError("down"))).get("/map/route", params=NEAR)
    assert response.status_code == 503
    assert response.headers["Cache-Control"] == "no-store"


def test_spent_budget_turns_routing_off_for_the_day(monkeypatch):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "route_daily_budget", 0)
    fake = FakeRouteClient()
    body = _app(fake).get("/map/route", params=NEAR).json()
    assert body["available"] is False
    assert fake.calls == []


def test_ors_client_reads_the_summary_and_treats_no_route_as_none():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["Authorization"] == "secret"
        if request.url.path.endswith("foot-walking"):
            return httpx.Response(404, json={"error": {"code": 2010}})
        return httpx.Response(200, json={"routes": [{"summary": {"distance": 1000.0, "duration": 120.0}}]})

    http = httpx.Client(transport=httpx.MockTransport(handler), headers={"Authorization": "secret"})
    client = OrsRouteClient(api_key="secret", base_url="https://ors.test", user_agent="t", timeout_seconds=2, client=http)
    assert client.route("car", (54.3, 10.1), (54.4, 10.2)) == {"distance_m": 1000.0, "duration_s": 120.0}
    assert client.route("foot", (54.3, 10.1), (54.4, 10.2)) is None


def test_ors_client_raises_on_server_errors():
    http = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(502)))
    client = OrsRouteClient(api_key="k", base_url="https://ors.test", user_agent="t", timeout_seconds=2, client=http)
    try:
        client.route("car", (54.3, 10.1), (54.4, 10.2))
    except RouteProviderError:
        return
    raise AssertionError("expected RouteProviderError")
