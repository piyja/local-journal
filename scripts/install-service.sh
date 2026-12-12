#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="$(command -v node)"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
UNIT_DIR="$CONFIG_HOME/systemd/user"
UNIT_FILE="$UNIT_DIR/stillnote.service"
SERVICE_PORT="${PORT:-3001}"
ESCAPED_ROOT="${ROOT_DIR// /\\x20}"
ESCAPED_NODE="${NODE_BIN// /\\x20}"

if [[ "$(uname -s)" != "Linux" ]] || ! command -v systemctl >/dev/null 2>&1; then
  echo 'The automatic service installer requires Linux with systemd.' >&2
  exit 1
fi

if ! systemctl --user show-environment >/dev/null 2>&1; then
  echo 'Cannot reach the systemd user service manager in this session.' >&2
  echo 'Run this from a logged-in desktop or shell session with systemd --user available.' >&2
  exit 1
fi

cd "$ROOT_DIR"
npm run build
mkdir -p "$UNIT_DIR"
cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Stillnote local journal
After=network.target

[Service]
Type=simple
WorkingDirectory=$ESCAPED_ROOT
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=$SERVICE_PORT
ExecStart=$ESCAPED_NODE $ESCAPED_ROOT/.server-dist/index.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now stillnote.service
echo 'Stillnote is enabled and started as a systemd user service.'
echo 'Check status with: systemctl --user status stillnote.service'
if command -v loginctl >/dev/null 2>&1 && [[ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null || true)" != 'yes' ]]; then
  echo 'Enabling user lingering so Stillnote starts at boot before you sign in…'
  if command -v sudo >/dev/null 2>&1 && sudo loginctl enable-linger "$USER"; then
    echo 'User lingering enabled.'
  else
    echo "Could not enable lingering automatically. Run: sudo loginctl enable-linger $USER"
  fi
fi
echo "LAN URL: http://<host-wifi-ip>:$SERVICE_PORT"
