#!/usr/bin/env bash
# Start frontend (Vite) and backend (Flask) with auto-reload.
# Usage: ./dev.sh
#   Ctrl-C stops both processes.

set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/app/back-end"
FRONTEND="$ROOT/app/front-end"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"
BACKEND_PORT="${BACKEND_PORT:-8000}"
FRONTEND_HOST="${FRONTEND_HOST:-127.0.0.1}"
BACKEND_HOST="${BACKEND_HOST:-127.0.0.1}"
export FRONTEND_PORT BACKEND_PORT FRONTEND_HOST BACKEND_HOST
# Use Vite's local proxy unless the caller supplies an explicit backend URL.
export VITE_BACKEND_URL="${VITE_BACKEND_URL:-}"

ensure_port_free() {
  local port="$1"
  local label="$2"
  if command -v lsof >/dev/null && lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Error: ${label} port ${port} is already in use." >&2
    exit 1
  fi
}

ensure_port_free "$BACKEND_PORT" "backend"
ensure_port_free "$FRONTEND_PORT" "frontend"

cd "$ROOT"
# Resolve Node here so version-manager shims use the same runtime in both directories.
NODE_BIN="$(node -p 'process.execPath')"
export PATH="$(dirname "$NODE_BIN"):$PATH"
if ! command -v curl >/dev/null; then
  echo "Error: curl is required to check service readiness." >&2
  exit 1
fi

if [ ! -x "$FRONTEND/node_modules/.bin/vite" ]; then
  npm --prefix "$FRONTEND" ci
fi

BACKEND_PYTHON="$BACKEND/.venv/bin/python"
if ! "$BACKEND_PYTHON" -c 'import flask' >/dev/null 2>&1; then
  UV="$(command -v uv || true)"
  UV="${UV:-$HOME/.local/bin/uv}"
  if [ ! -x "$UV" ]; then
    echo "Error: uv is required to install the backend dependencies." >&2
    exit 1
  fi
  (
    cd "$BACKEND"
    UV_CACHE_DIR="${UV_CACHE_DIR:-$ROOT/.uv-cache}" "$UV" sync --locked --no-dev
  )
fi

server_url() {
  local host="$1"
  [ "$host" != "0.0.0.0" ] || host="127.0.0.1"
  printf 'http://%s:%s' "$host" "$2"
}

wait_for_http() {
  local pid="$1" url="$2" label="$3"
  local deadline=$((SECONDS + 30))
  until curl -fsS --max-time 1 "$url" >/dev/null 2>&1; do
    if ! kill -0 "$pid" 2>/dev/null || [ "$SECONDS" -ge "$deadline" ]; then
      echo "Error: $label did not become ready at $url. Check the logs above." >&2
      return 1
    fi
    sleep 0.25
  done
}

# Each service gets a process group so cleanup includes reloaders and subprocesses.
set -m
PIDS=()
cleanup() {
  local pid
  for pid in "${PIDS[@]}"; do
    kill -TERM -- "-$pid" 2>/dev/null || true
  done
  wait "${PIDS[@]}" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

BACKEND_URL="$(server_url "$BACKEND_HOST" "$BACKEND_PORT")"
FRONTEND_URL="$(server_url "$FRONTEND_HOST" "$FRONTEND_PORT")"
echo "Starting backend at $BACKEND_URL ..."
(
  cd "$BACKEND"
  exec "$BACKEND_PYTHON" -m flask --app app run --host "$BACKEND_HOST" -p "$BACKEND_PORT" --reload
) &
BACKEND_PID="$!"
PIDS+=("$BACKEND_PID")
wait_for_http "$BACKEND_PID" "$BACKEND_URL/api/v1/health" "Backend"

echo "Starting frontend at $FRONTEND_URL ..."
(
  cd "$FRONTEND"
  exec npm run dev -- --host "$FRONTEND_HOST" --port "$FRONTEND_PORT" --strictPort
) &
FRONTEND_PID="$!"
PIDS+=("$FRONTEND_PID")
wait_for_http "$FRONTEND_PID" "$FRONTEND_URL/api/v1/health" "Frontend API proxy"

printf '\nChronoGeoLab is ready at %s\nOpenRouter setup: %s/?assistant=openrouter\nBackend health: %s/api/v1/health\nPress Ctrl-C to stop both services.\n' \
  "$FRONTEND_URL" "$FRONTEND_URL" "$BACKEND_URL"
while kill -0 "$BACKEND_PID" 2>/dev/null && kill -0 "$FRONTEND_PID" 2>/dev/null; do
  sleep 1
done

echo "Error: a development service stopped. Check the logs above." >&2
exit 1
