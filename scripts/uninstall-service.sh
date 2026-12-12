#!/usr/bin/env bash
set -euo pipefail

UNIT_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/stillnote.service"
systemctl --user disable --now stillnote.service 2>/dev/null || true
rm -f "$UNIT_FILE"
systemctl --user daemon-reload
echo 'Stillnote auto-start service removed. Journal data was kept.'
