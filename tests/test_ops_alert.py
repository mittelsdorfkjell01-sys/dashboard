"""Operations alerts become one GitHub issue per problem (mailed to the owner)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import scripts.neon_usage_monitor as monitor
import scripts.ops_alert as ops

ENV = {"GITHUB_TOKEN": "t", "GITHUB_REPOSITORY": "o/r", "GITHUB_REPOSITORY_OWNER": "o"}


class FakeGitHub:
    def __init__(self, issues=()):
        self.issues = list(issues)
        self.calls = []

    def __call__(self, method, path, token, body=None):
        self.calls.append((method, path, body))
        if method == "GET":
            state = "closed" if "state=closed" in path else "open"
            return [issue for issue in self.issues if issue["state"] == state]
        return {}


def test_open_creates_one_issue_that_mentions_the_owner(monkeypatch):
    github = FakeGitHub()
    monkeypatch.setattr(ops, "_request", github)
    assert ops.alert("open", "Job kaputt", "Text", env=ENV) == "opened"
    method, path, body = github.calls[-1]
    assert (method, path) == ("POST", "/repos/o/r/issues")
    assert body["title"] == "[Betrieb] Job kaputt"
    assert body["body"].startswith("@o Text")


def test_open_is_quiet_while_the_same_issue_is_open(monkeypatch):
    github = FakeGitHub([{"title": "[Betrieb] Job kaputt", "number": 7, "state": "open"}])
    monkeypatch.setattr(ops, "_request", github)
    assert ops.alert("open", "Job kaputt", "Text", env=ENV) == "already-open"
    assert all(method == "GET" for method, _path, _body in github.calls)


def test_once_never_reopens_a_closed_notice(monkeypatch):
    github = FakeGitHub([{"title": "[Betrieb] Neon 75 %", "number": 3, "state": "closed"}])
    monkeypatch.setattr(ops, "_request", github)
    assert ops.alert("open", "Neon 75 %", "Text", once=True, env=ENV) == "already-sent"
    assert ops.alert("open", "Neon 75 %", "Text", env=ENV) == "opened"


def test_resolve_comments_and_closes(monkeypatch):
    github = FakeGitHub([{"title": "[Betrieb] Job kaputt", "number": 7, "state": "open"}])
    monkeypatch.setattr(ops, "_request", github)
    assert ops.alert("resolve", "Job kaputt", "Wieder ok", env=ENV) == "closed"
    assert github.calls[-1] == ("PATCH", "/repos/o/r/issues/7", {"state": "closed"})


def test_without_a_token_nothing_is_sent(monkeypatch, capsys):
    monkeypatch.setattr(ops, "_request", lambda *a, **k: (_ for _ in ()).throw(AssertionError))
    assert ops.alert("open", "x", "y", env={}) == "skipped"
    assert "not sent" in capsys.readouterr().out


def test_stale_forecast_opens_and_a_fresh_run_resolves(monkeypatch):
    monkeypatch.setenv("GITHUB_TOKEN", "t")
    monkeypatch.setenv("GITHUB_REPOSITORY", "o/r")
    now = datetime(2026, 12, 25, 12, tzinfo=timezone.utc)
    sent = []
    monkeypatch.setattr(monitor, "alert", lambda action, title, body, **_: sent.append(action) or action)
    monkeypatch.setattr(monitor, "_last_success", lambda *_: now - timedelta(hours=20))
    assert monitor._check_forecast_runs(now) == "open"
    monkeypatch.setattr(monitor, "_last_success", lambda *_: now - timedelta(hours=2))
    assert monitor._check_forecast_runs(now) == "resolve"
    monkeypatch.setattr(monitor, "_last_success", lambda *_: None)
    assert monitor._check_forecast_runs(now) == "open"
