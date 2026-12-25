"""Report production Neon usage without connecting to Postgres.

Besides the run summary it mails the owner (a GitHub issue, scripts/ops_alert)
once a month when a Free-plan limit reaches 75 % and again at 90 %, and when
the forecast refresh has not succeeded for ``FORECAST_STALE_HOURS``.
"""

from datetime import datetime, timedelta, timezone
import json
import os
import urllib.request

from scripts.ops_alert import alert as _send_alert


def alert(*args, **kwargs) -> str:
    """A failed notification must not break the usage report itself."""
    try:
        return _send_alert(*args, **kwargs)
    except OSError as exc:
        _annotation("warning", "Alert not sent", type(exc).__name__)
        return "failed"

from scripts.neon_transfer_guard import (
    FREE_TRANSFER_BYTES,
    _annotation,
    _append_summary,
    fetch_project,
    usage_counter,
)


def main() -> int:
    api_key = os.getenv("NEON_API_KEY", "").strip()
    project_id = os.getenv("NEON_PROJECT_ID", "").strip()
    if not api_key or not project_id:
        _annotation("error", "Neon usage unavailable", "Configure the project ID and API key.")
        return 1

    metrics = (
        ("DB transfer (GB)", "data_transfer_bytes", 1_000_000_000, FREE_TRANSFER_BYTES),
        ("Compute (CU-hours)", "compute_time_seconds", 3600, 100 * 3600),
        ("Project storage incl. history (GB)", "synthetic_storage_size", 1_000_000_000, 1_000_000_000),
    )
    try:
        project = fetch_project(api_key, project_id)
    except (OSError, ValueError) as exc:
        _annotation("error", "Neon usage unavailable", type(exc).__name__)
        return 1

    lines = ["### Neon usage", "Thresholds are operational budgets, not provider quota checks."]
    failed = False
    near: dict[int, list[str]] = {75: [], 90: []}
    for label, key, unit, default_budget in metrics:
        try:
            value = usage_counter(project, key)
            budget = int(os.getenv(f"NEON_BUDGET_{key.upper()}") or default_budget)
            if budget <= 0:
                raise ValueError("budget must be positive")
        except ValueError:
            message = f"{label}: unavailable counter or invalid budget"
            lines.append(message)
            _annotation("error", "Neon usage unavailable", message)
            failed = True
            continue

        percent = value * 100 / budget
        line = f"{label}: {value / unit:.3f} / {budget / unit:g} ({percent:.1f}%)"
        lines.append(line)
        for level in near:
            if percent >= level:
                near[level].append(line)
        if percent >= 85:
            _annotation("error", "Neon budget at 85% or above", line)
            failed = True
        elif percent >= 75:
            _annotation("warning", "Neon budget at 75% or above", line)
        elif percent >= 60:
            _annotation("warning", "Neon budget at 60% or above", line)

    summary = "\n\n".join(lines)
    print(summary)
    _append_summary(summary)
    period = str(project.get("consumption_period_start") or "")[:7] or "aktueller Monat"
    for level, hits in near.items():
        if hits:
            alert("open", f"Neon: Gratis-Limit zu {level} % erreicht ({period})", _quota_body(level, hits), once=True)
    _check_forecast_runs()
    return int(failed)


FORECAST_STALE_HOURS = 13
FORECAST_WORKFLOW = "forecast-refresh.yml"
STALE_TITLE = "Vorhersagen werden nicht mehr aktualisiert"


def _quota_body(level: int, hits: list[str]) -> str:
    listed = "\n".join(f"- {line}" for line in hits)
    return (
        f"Mindestens ein Neon-Wert hat {level} % des Gratis-Kontingents erreicht:\n\n{listed}\n\n"
        "Bei 4,5 GB Datenverkehr stoppt der Schutz die Vorhersage-Jobs; ab 5 GB darf Neon "
        "die Datenbank laut Gratis-Tarif bis Monatsende anhalten. Optionen: Verbrauch prüfen (Lauf-Zusammenfassung "
        "„Production Neon usage“) oder auf den bezahlten Launch-Tarif wechseln."
    )


def _last_success(repo: str, token: str, workflow: str) -> datetime | None:
    request = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/actions/workflows/{workflow}/runs"
        "?status=success&per_page=1",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "surfwinddata-ops-alert",
        },
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        runs = json.loads(response.read()).get("workflow_runs") or []
    if not runs:
        return None
    return datetime.fromisoformat(runs[0]["updated_at"].replace("Z", "+00:00"))


def _check_forecast_runs(now: datetime | None = None) -> str:
    """Alert (or resolve) when the last successful forecast refresh is too old."""
    token = os.getenv("GITHUB_TOKEN", "").strip()
    repo = os.getenv("GITHUB_REPOSITORY", "").strip()
    if not token or not repo:
        return "skipped"
    try:
        last = _last_success(repo, token, FORECAST_WORKFLOW)
    except (OSError, ValueError, KeyError) as exc:
        _annotation("warning", "Forecast freshness unavailable", type(exc).__name__)
        return "unavailable"
    now = now or datetime.now(timezone.utc)
    if last is not None and now - last < timedelta(hours=FORECAST_STALE_HOURS):
        return alert("resolve", STALE_TITLE, f"Wieder in Ordnung: letzter erfolgreicher Lauf {last:%Y-%m-%d %H:%M} UTC.")
    status = (
        f"war seit {last:%Y-%m-%d %H:%M} UTC nicht mehr erfolgreich"
        if last else "war noch nie erfolgreich"
    )
    return alert(
        "open", STALE_TITLE,
        f"Der Job „Spot Forecast Refresh“ {status}. "
        "Die Reihen „Aktuelle Topspots“ und „Für nächste Woche vormerken“ leeren sich, "
        "sobald die Snapshots älter als 12 Stunden sind. Häufigste Ursache: der Neon-"
        "Schutz (Datenverkehr über 4,5 GB) oder ein Fehler beim Wetteranbieter.",
    )


if __name__ == "__main__":
    raise SystemExit(main())
