"""A height tile fetch survives a dropped connection (2026-12-28)."""

import httpx
import pytest

from app.terrain_flow import dem


class FlakyClient:
    def __init__(self, failures: int, status: int = 200):
        self.failures = failures
        self.status = status
        self.calls = 0

    def get(self, url: str) -> httpx.Response:
        self.calls += 1
        if self.calls <= self.failures:
            raise httpx.ConnectError("reset", request=httpx.Request("GET", url))
        return httpx.Response(self.status, content=b"png", request=httpx.Request("GET", url))


@pytest.fixture(autouse=True)
def no_pauses(monkeypatch):
    monkeypatch.setattr(dem, "FETCH_RETRY_PAUSES_S", (0.0, 0.0, 0.0))
    monkeypatch.setattr(dem.time, "sleep", lambda _: None)


def test_retries_a_dropped_connection(tmp_path):
    source = dem.TerrariumDem(tmp_path)
    source._client = FlakyClient(failures=2)
    assert source._http_fetch(9, 1, 2) == b"png"
    assert source._client.calls == 3


def test_gives_up_after_the_last_retry(tmp_path):
    source = dem.TerrariumDem(tmp_path)
    source._client = FlakyClient(failures=10)
    with pytest.raises(httpx.TransportError):
        source._http_fetch(9, 1, 2)
    assert source._client.calls == 4


def test_missing_tile_is_none_without_retry(tmp_path):
    source = dem.TerrariumDem(tmp_path)
    source._client = FlakyClient(failures=0, status=404)
    assert source._http_fetch(9, 1, 2) is None
    assert source._client.calls == 1
