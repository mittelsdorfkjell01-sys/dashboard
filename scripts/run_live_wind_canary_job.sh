#!/usr/bin/env bash
set -euo pipefail

job="${1:-}"
repo="${LIVE_WIND_REPOSITORY_DIR:?LIVE_WIND_REPOSITORY_DIR is required}"
expected_commit="${LIVE_WIND_DEPLOYED_COMMIT:?LIVE_WIND_DEPLOYED_COMMIT is required}"
probe_sha="${LIVE_WIND_CANARY_PROBE_SHA256:?LIVE_WIND_CANARY_PROBE_SHA256 is required}"

cd "$repo"
test "$(git rev-parse HEAD)" = "$expected_commit"
git diff --quiet
git diff --cached --quiet
test -z "$(git ls-files --others --exclude-standard)"

export TZ=UTC
export LIVE_WIND_RUNNER_JOB_ID="systemd-canary-${job}-$(date -u +%Y%m%dT%H%M%SZ)-$$"

case "$job" in
  cycle)
    python -m scripts.live_wind_canary canary-cycle \
      --expected-probe-sha256 "$probe_sha"
    ;;
  report)
    python -m scripts.live_wind_canary canary-report
    ;;
  status)
    python -m scripts.live_wind_canary canary-status
    ;;
  *)
    echo "usage: $0 {cycle|report|status}" >&2
    exit 64
    ;;
esac
