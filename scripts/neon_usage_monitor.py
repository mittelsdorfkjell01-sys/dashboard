"""Report production Neon usage without connecting to Postgres."""

import os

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
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
