#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# Start im Container: Ordner für die Anmeldungen der CLIs (HOME) und für Agenten-Sitzungen im Volume anlegen.
set -e
# Ein unterbrochenes Zurückspielen: Es lägen Dateien aus zwei Ständen nebeneinander (deploy/restore.sh).
if [ -e /data/.restoring ]; then
  echo "A restore was interrupted. Run ./restore.sh undo next to docker-compose.yml, then the server starts again." >&2
  exit 1
fi
mkdir -p "$HOME" /data/agents
# Das Bündel startet ein Mehrfaches schneller als der Quellcode über tsx (apps/server/scripts/bundle.mjs).
if [ -f dist/based-server.cjs ]; then
  NODE_COMPILE_CACHE="$PWD/dist/cache" exec node dist/based-server.cjs "$@"
fi
exec node --import tsx src/main.ts "$@"
