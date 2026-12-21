#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# Run from a frozen checkout with installed pnpm dependencies. No network or owner accounts.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in ""|--pilot|--simulate) ;; *) exit 2 ;; esac
revision=${BASED_SOAK_REVISION:-$(git rev-parse HEAD)}
exec docker run -d --user "$(id -u):$(id -g)" --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
  --name "based-day${1:-}-${revision:0:8}" --tmpfs /tmp:rw,exec,size=512m \
  -v "$PWD:/app:ro" -w /app/apps/server -e HOME=/tmp -e BASED_SOAK_REVISION="$revision" \
  node:22-bookworm-slim node --import tsx test/automation-day.ts "$@"
