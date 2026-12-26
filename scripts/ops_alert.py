"""Turn an operations alert into a GitHub issue, so it reaches the owner by mail.

Workflow annotations and red runs went unnoticed for weeks (the forecast job
failed 29 times in December 2026 without anyone seeing it). An issue that
mentions the repository owner sends a GitHub notification mail instead.

* ``open``: create the issue unless one with the same title is already open
  (one mail per problem, not one per hourly run).
* ``resolve``: comment and close the open issue with that title, if any.

Uses only the workflow's ``GITHUB_TOKEN`` (``issues: write``); outside GitHub
Actions, or without a token, it prints the alert and does nothing else.
"""

from __future__ import annotations

import argparse
import json
import os
import urllib.parse
import urllib.request

API = "https://api.github.com"
PREFIX = "[Betrieb] "


def _request(method: str, path: str, token: str, body: dict | None = None):
    request = urllib.request.Request(
        f"{API}{path}",
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "surfwinddata-ops-alert",
        },
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        raw = response.read()
    return json.loads(raw) if raw else None


def _find_issue(repo: str, token: str, title: str, state: str = "open") -> dict | None:
    query = urllib.parse.urlencode({"state": state, "per_page": 100})
    for issue in _request("GET", f"/repos/{repo}/issues?{query}", token) or []:
        if issue.get("title") == title and "pull_request" not in issue:
            return issue
    return None


def alert(action: str, title: str, body: str, *, once: bool = False, env=os.environ) -> str:
    """Open or resolve one alert issue; returns what happened (for logs and tests).

    ``once``: never open a title twice, even after the owner closed it (monthly
    quota notices carry the month in their title).
    """
    title = title if title.startswith(PREFIX) else PREFIX + title
    token = env.get("GITHUB_TOKEN", "").strip()
    repo = env.get("GITHUB_REPOSITORY", "").strip()
    if not token or not repo:
        print(f"ops alert ({action}, not sent): {title}\n{body}")
        return "skipped"
    existing = _find_issue(repo, token, title)
    if action == "resolve":
        if existing is None:
            return "nothing-open"
        number = existing["number"]
        _request("POST", f"/repos/{repo}/issues/{number}/comments", token, {"body": body})
        _request("PATCH", f"/repos/{repo}/issues/{number}", token, {"state": "closed"})
        return "closed"
    if existing is not None:
        return "already-open"
    if once and _find_issue(repo, token, title, state="closed") is not None:
        return "already-sent"
    owner = env.get("GITHUB_REPOSITORY_OWNER", "").strip()
    run = ""
    if env.get("GITHUB_RUN_ID") and env.get("GITHUB_SERVER_URL"):
        run = f"\n\nLauf: {env['GITHUB_SERVER_URL']}/{repo}/actions/runs/{env['GITHUB_RUN_ID']}"
    mention = f"@{owner} " if owner else ""
    _request(
        "POST", f"/repos/{repo}/issues", token,
        {"title": title, "body": f"{mention}{body}{run}"},
    )
    return "opened"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("open", "resolve"))
    parser.add_argument("--title", required=True)
    parser.add_argument("--body", default="")
    parser.add_argument("--once", action="store_true", help="never reopen this title")
    args = parser.parse_args()
    try:
        print(alert(args.action, args.title, args.body, once=args.once))
    except OSError as exc:
        # An alert must never hide the original failure behind its own.
        print(f"::warning title=Alert not sent::{type(exc).__name__}: {args.title}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
