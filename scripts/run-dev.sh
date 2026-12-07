#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cleanup() {
  if [[ -n "${BACK_PID:-}" ]]; then
    kill "${BACK_PID}" 2>/dev/null || true
  fi
  if [[ -n "${FRONT_PID:-}" ]]; then
    kill "${FRONT_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "Starting MedSupply FastAPI backend on http://localhost:8000 ..."
(
  cd "${ROOT_DIR}/backend"
  exec .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
) &
BACK_PID=$!

echo "Starting MedSupply Vite frontend (live mode -> http://localhost:8000) on http://localhost:5173 ..."
(
  cd "${ROOT_DIR}/frontend"
  export VITE_USE_MOCK="${VITE_USE_MOCK:-false}"
  export VITE_API_BASE_URL="${VITE_API_BASE_URL:-http://localhost:8000}"
  export VITE_USER_ROLE="${VITE_USER_ROLE:-pharmacist}"
  exec npm run dev -- --host 127.0.0.1 --port 5173
) &
FRONT_PID=$!

wait

