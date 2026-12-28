"""Watch the free-tier limits that Neon's monitor does not cover (option 52, 2026-12-28).

* **Vercel** (Hobby, rolling 30 days, overage = blocked): every allowance from
  ``vercel billing usage --json``, read from the file given as first argument.
  On 2026-12-28 Active CPU stood at 86 % (3.43 of 4 h) without anyone noticing.
* **R2** (Free: 10 GB storage): the bucket's total size, by listing it.

At ``ALERT_PERCENT`` a limit opens one alert issue (scripts/ops_alert, a mail
to the owner); below ``RESOLVE_PERCENT`` that issue is closed again.

Not watched, because no counter exists for us: R2 operations (needs a
Cloudflare API token, the workflow only has S3 keys) and Esri imagery tiles
(public basemap without a key; browsers fetch them directly).

    vercel billing usage --json > usage.json
    python -m scripts.platform_usage_monitor usage.json
"""

from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass

from scripts.ops_alert import alert as _send_alert

ALERT_PERCENT = 70
RESOLVE_PERCENT = 60
R2_FREE_BYTES = 10 * 1000**3


@dataclass(frozen=True)
class Reading:
    name: str
    used: float
    limit: float
    unit: str

    @property
    def percent(self) -> float:
        return self.used * 100 / self.limit if self.limit > 0 else 0.0

    def line(self) -> str:
        return f"{self.name}: {self.used:,.2f} / {self.limit:,.0f} {self.unit} ({self.percent:.0f} %)"


def vercel_readings(usage: dict) -> list[Reading]:
    """One reading per allowance with a limit, from ``vercel billing usage --json``."""
    out = []
    for item in usage.get("allowances") or []:
        limit = item.get("limit") or item.get("included")
        if not limit:
            continue
        out.append(Reading(f"Vercel {item.get('name', item.get('product', '?'))}", float(item.get("used") or 0), float(limit), str(item.get("unit") or "")))
    return out


def r2_reading(env=os.environ) -> Reading | None:
    """The bucket's total size; None without credentials (local runs)."""
    if not env.get("FORECAST_R2_ACCESS_KEY_ID"):
        return None
    from scripts.depth_tiles_upload import r2_client

    client = r2_client()
    total = 0
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=env["FORECAST_R2_BUCKET"]):
        total += sum(obj["Size"] for obj in page.get("Contents") or [])
    return Reading("R2 Speicher", total / 1000**3, R2_FREE_BYTES / 1000**3, "GB")


def decide(readings: list[Reading]) -> list[tuple[str, Reading]]:
    """(open|resolve|ok, reading) per limit."""
    out = []
    for reading in readings:
        if reading.percent >= ALERT_PERCENT:
            out.append(("open", reading))
        elif reading.percent < RESOLVE_PERCENT:
            out.append(("resolve", reading))
        else:
            out.append(("ok", reading))
    return out


def _title(reading: Reading) -> str:
    return f"{reading.name}: Gratis-Limit über {ALERT_PERCENT} %"


def main(argv: list[str]) -> int:
    with open(argv[0], encoding="utf-8") as handle:
        readings = vercel_readings(json.load(handle))
    r2 = r2_reading()
    if r2 is not None:
        readings.append(r2)
    if not readings:
        print("no usage readings")
        return 1
    summary = "\n".join(f"- {r.line()}" for r in readings)
    print(summary)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as handle:
            handle.write(f"### Plattform-Verbrauch\n\n{summary}\n")
    for action, reading in decide(readings):
        try:
            if action == "open":
                _send_alert("open", _title(reading), (
                    f"{reading.line()}\n\nBei Vercel Hobby werden Funktionen ab 100 % gesperrt (rollierend 30 Tage), "
                    "bei R2 kostet Speicher über 10 GB Geld. Runbook: docs/map-runbook.md."
                ))
            elif action == "resolve":
                _send_alert("resolve", _title(reading), f"Wieder unter {RESOLVE_PERCENT} %: {reading.line()}")
        except OSError as exc:
            print(f"alert not sent: {type(exc).__name__}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
