#!/usr/bin/env bash
set -euo pipefail

job="${1:-}"
repo="${LIVE_WIND_REPOSITORY_DIR:?LIVE_WIND_REPOSITORY_DIR is required}"
expected_commit="${LIVE_WIND_DEPLOYED_COMMIT:?LIVE_WIND_DEPLOYED_COMMIT is required}"
probe_sha="${LIVE_WIND_CAPTURE_PROBE_SHA256:?LIVE_WIND_CAPTURE_PROBE_SHA256 is required}"

cd "$repo"
test "$(git rev-parse HEAD)" = "$expected_commit"
git diff --quiet
git diff --cached --quiet
test -z "$(git ls-files --others --exclude-standard)"

export TZ=UTC
export LIVE_WIND_RUNNER_JOB_ID="systemd-shadow-${job}-$(date -u +%Y%m%dT%H%M%SZ)-$$"

python -m scripts.exact_run_preflight \
  --persistence verify \
  --require-new-job \
  --expected-probe-sha256 "$probe_sha"

case "$job" in
  cycle)
    python -m scripts.station_capture_worker status >/dev/null
    python -m scripts.exact_run_worker residuals
    python -m scripts.live_wind_shadow_enqueue
    python -m scripts.live_wind_worker
    python -m scripts.live_wind_holdouts build --limit 25
    python -m scripts.live_wind_doctor --no-rasters --fail-on-alert
    ;;
  doctor)
    python -m scripts.exact_run_worker status
    python -m scripts.station_capture_worker doctor
    python -m scripts.live_wind_doctor --no-rasters --fail-on-alert
    ;;
  *)
    echo "usage: $0 {cycle|doctor}" >&2
    exit 64
    ;;
esac
