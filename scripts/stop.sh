#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
PID_FILE="$ROOT_DIR/.stillnote.pid"
PORT_FILE="$ROOT_DIR/.stillnote.port"

if [[ ! -f "$PID_FILE" ]]; then
  echo 'Stillnote is not running from the start script.'
  exit 0
fi

server_pid="$(<"$PID_FILE")"
if [[ ! "$server_pid" =~ ^[0-9]+$ ]]; then
  echo 'The Stillnote pid file is invalid; removing it without stopping any process.' >&2
  rm -f "$PID_FILE" "$PORT_FILE"
  exit 1
fi

process_args="$(ps -p "$server_pid" -o args= 2>/dev/null || true)"
if [[ -z "$process_args" ]]; then
  rm -f "$PID_FILE" "$PORT_FILE"
  echo 'Stillnote was already stopped.'
  exit 0
fi

if [[ "$process_args" != *"$ROOT_DIR/.server-dist/index.js"* ]]; then
  echo "PID ${server_pid} no longer belongs to Stillnote; refusing to stop it." >&2
  rm -f "$PID_FILE" "$PORT_FILE"
  exit 1
fi

echo 'Stopping Stillnote…'
kill -TERM "$server_pid"
for _ in {1..50}; do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    rm -f "$PID_FILE" "$PORT_FILE"
    echo 'Stillnote stopped.'
    exit 0
  fi
  sleep 0.2
done

echo "Stillnote (pid ${server_pid}) has not stopped yet. Check .stillnote.log before trying again." >&2
exit 1
