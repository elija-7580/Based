#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# Start im Container: Ordner für die Anmeldungen der CLIs (HOME) und für Agenten-Sitzungen im Volume anlegen.
set -e
mkdir -p "$HOME" /data/agents
exec node --import tsx src/main.ts "$@"
