# Agent instructions

## Load code changes into the running app

After changing application code, styles, server code, or build configuration, make sure the local app is serving the new build before reporting the work complete.

1. Run `npm run build` and resolve any build errors.
2. Stop the managed local service with `./scripts/stop.sh`.
3. Start it again with `./scripts/start.sh` (this script builds before launching).
4. Confirm the service responds at the port reported by the script, normally `http://127.0.0.1:3001/api/health`, and reports `{"ok":true}`.

If the app is running through a different development command, stop that specific app process and start it again with the same command. Do not stop unrelated processes. If restart fails, inspect the reported error and logs, explain that the new build is not loaded, and do not claim the app is running with the changes.

Do not delete Relate database lock files or modify journal data just to make a restart succeed. Diagnose the lock and preserve the local journal; report the blocker if it cannot be resolved safely.
