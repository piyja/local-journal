#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3001}"
cd "$ROOT_DIR"
npm run build
systemctl --user restart stillnote.service
for _ in {1..30}; do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null | grep -Fq '"ok":true'; then
    echo "Stillnote is ready at http://127.0.0.1:${PORT} and on the host's Wi-Fi address."
    exit 0
  fi
  sleep 0.2
done
echo 'Stillnote did not become healthy. Check: systemctl --user status stillnote.service' >&2
exit 1
