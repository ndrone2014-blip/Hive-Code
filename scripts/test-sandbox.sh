#!/usr/bin/env bash
# Builds the sandbox image, starts the runner and runs the isolation test against it.
# Needs Docker. Usage: scripts/test-sandbox.sh
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -t hive-sandbox:latest workers/execution/sandbox
TOKEN=$(python3 -c "import secrets; print(secrets.token_urlsafe(24))")
(cd workers/execution && RUNNER_TOKEN="$TOKEN" ../../backend/.venv/bin/uvicorn runner:app --port 9123 >/tmp/hive-runner.log 2>&1 &) 
trap 'pkill -f "runner:app --port 9123" || true' EXIT
sleep 3
cd backend
HIVE_TEST_RUNNER_URL=http://localhost:9123 HIVE_TEST_RUNNER_TOKEN="$TOKEN" .venv/bin/pytest -q tests/test_admin_and_exec.py -k sandbox
