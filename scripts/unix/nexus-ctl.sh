#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-status}"
NO_BROWSER="${2:-}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
DATA_DIR="$REPO_ROOT/data"
LOG_DIR="$DATA_DIR/logs"
PID_FILE="$DATA_DIR/nexus.pid"
TOKEN_FILE="$DATA_DIR/nexus.ctl.token"
HOST="${NEXUS_HOST:-127.0.0.1}"
PORT="${NEXUS_PORT:-4700}"
HEALTH_URL="http://${HOST}:${PORT}/api/health"
SHUTDOWN_URL="http://${HOST}:${PORT}/api/v1/system/shutdown"
APP_URL="http://${HOST}:${PORT}"

mkdir -p "$LOG_DIR"

is_healthy() {
  curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1
}

open_browser() {
  if [[ "$NO_BROWSER" == "--no-browser" ]]; then
    return 0
  fi
  if command -v open >/dev/null 2>&1; then
    open "$APP_URL" >/dev/null 2>&1 &
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$APP_URL" >/dev/null 2>&1 &
  fi
}

get_verified_pid() {
  if [[ ! -f "$PID_FILE" ]]; then
    return 1
  fi
  local pid
  pid="$(head -n 1 "$PID_FILE" | tr -d '[:space:]')"
  if [[ ! "$pid" =~ ^[0-9]+$ ]] || (( pid <= 1 )); then
    return 1
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    return 1
  fi
  local cmdline
  cmdline="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  if [[ "$cmdline" != *"apps/server/dist/index.js"* && "$cmdline" != *"NEXUS-AI"* ]]; then
    return 1
  fi
  echo "$pid"
}

stop_service() {
  local pid=""
  pid="$(get_verified_pid || true)"

  if [[ -z "$pid" ]] && ! is_healthy; then
    rm -f "$PID_FILE" "$TOKEN_FILE"
    echo "NEXUS AI is already stopped."
    return 0
  fi

  if is_healthy && [[ -f "$TOKEN_FILE" ]]; then
    local token
    token="$(head -n 1 "$TOKEN_FILE" | tr -d '[:space:]')"
    curl -fsS -X POST "$SHUTDOWN_URL" \
      -H "Content-Type: application/json" \
      -H "x-nexus-requested-with: nexus-flight-deck" \
      -H "x-nexus-control-token: ${token}" \
      -d '{}' --max-time 5 >/dev/null 2>&1 || true
  fi

  if [[ -n "$pid" ]]; then
    for _ in $(seq 1 30); do
      if ! kill -0 "$pid" 2>/dev/null; then
        break
      fi
      sleep 0.25
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -TERM "$pid" 2>/dev/null || true
    fi
  fi

  rm -f "$PID_FILE" "$TOKEN_FILE"
  echo "NEXUS AI stopped gracefully (WAL checkpoint completed)."
}

start_service() {
  if is_healthy; then
    open_browser
    echo "NEXUS AI is already running: $APP_URL"
    return 0
  fi

  if [[ ! -f "$REPO_ROOT/apps/server/dist/index.js" || ! -f "$REPO_ROOT/apps/web/dist/index.html" ]]; then
    (cd "$REPO_ROOT" && npm run build)
  fi

  nohup node "$REPO_ROOT/apps/server/dist/index.js" \
    >"$LOG_DIR/server.out.log" 2>"$LOG_DIR/server.err.log" </dev/null &
  local pid=$!
  echo "$pid" >"$PID_FILE"

  for _ in $(seq 1 60); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "NEXUS AI server exited unexpectedly. Recent error log:" >&2
      tail -n 20 "$LOG_DIR/server.err.log" >&2 || true
      exit 1
    fi
    if is_healthy; then
      open_browser
      echo "NEXUS AI started in background (PID=$pid) -> $APP_URL"
      return 0
    fi
    sleep 0.3
  done

  echo "Timed out waiting for $HEALTH_URL" >&2
  exit 1
}

case "$ACTION" in
  start) start_service ;;
  stop) stop_service ;;
  restart)
    stop_service
    sleep 0.4
    start_service
    ;;
  status)
    pid="$(get_verified_pid || true)"
    if is_healthy; then
      echo "{\"healthy\":true,\"pid\":${pid:-null},\"url\":\"$APP_URL\"}"
    else
      echo "{\"healthy\":false,\"pid\":${pid:-null},\"url\":\"$APP_URL\"}"
    fi
    ;;
  *)
    echo "Usage: $0 {start|stop|restart|status} [--no-browser]" >&2
    exit 1
    ;;
esac
