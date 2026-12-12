#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PID_FILE="$ROOT_DIR/.stillnote.pid"
PORT_FILE="$ROOT_DIR/.stillnote.port"
LOG_FILE="$ROOT_DIR/.stillnote.log"
PORT="${PORT:-3001}"
LISTEN_HOST="${HOST:-0.0.0.0}"

matches_stillnote() {
  local pid="$1"
  ps -p "$pid" -o args= 2>/dev/null | grep -Fq "$ROOT_DIR/.server-dist/index.js"
}

if [[ -f "$PID_FILE" ]]; then
  existing_pid="$(<"$PID_FILE")"
  if [[ "$existing_pid" =~ ^[0-9]+$ ]] && kill -0 "$existing_pid" 2>/dev/null && matches_stillnote "$existing_pid"; then
    running_port="$(cat "$PORT_FILE" 2>/dev/null || printf '%s' "$PORT")"
    echo "Stillnote is already running on ${LISTEN_HOST}:${running_port} (pid ${existing_pid})."
    exit 0
  fi
  rm -f "$PID_FILE" "$PORT_FILE"
fi

if curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null | grep -Fq '"ok":true'; then
  echo "A Stillnote server is already responding on port ${PORT}, but it is not managed by this script." >&2
  echo "Stop that server first, or choose another port with PORT=3010 ./scripts/start.sh." >&2
  exit 1
fi

echo 'Building Stillnote…'
npm run build

echo "Starting Stillnote on ${LISTEN_HOST}:${PORT}…"
setsid bash -c 'printf "%s\n" "$$" > "$1"; shift; exec "$@"' stillnote-server "$PID_FILE" env NODE_ENV=production HOST="$LISTEN_HOST" PORT="$PORT" node "$ROOT_DIR/.server-dist/index.js" >> "$LOG_FILE" 2>&1 < /dev/null &
launcher_pid=$!
printf '%s\n' "$PORT" > "$PORT_FILE"

for _ in {1..30}; do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null | grep -Fq '"ok":true'; then
    server_pid="$(<"$PID_FILE")"
    echo "Stillnote is listening on ${LISTEN_HOST}:${PORT}"
    echo "On this computer: http://127.0.0.1:${PORT}"
    if [[ "$LISTEN_HOST" == "0.0.0.0" ]]; then
      echo "On Wi-Fi: use this computer's Wi-Fi IPv4 address with port ${PORT}."
    fi
    echo "Log: ${LOG_FILE}"
    exit 0
  fi
  if ! kill -0 "$launcher_pid" 2>/dev/null; then
    break
  fi
  sleep 0.2
done

rm -f "$PID_FILE" "$PORT_FILE"
echo 'Stillnote did not start. Recent log output:' >&2
tail -n 25 "$LOG_FILE" >&2 || true
exit 1
