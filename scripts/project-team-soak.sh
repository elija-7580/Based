#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

# A single pass by default. Set the duration in seconds to repeat on a test host.
set -euo pipefail
cd "$(dirname "$0")/.."
duration=${1:-0}
[[ "$duration" =~ ^(0|[1-9][0-9]{0,5})$ ]] || { echo "usage: bash scripts/project-team-soak.sh [seconds]" >&2; exit 2; }
start=$SECONDS
iteration=0
while true; do
  iteration=$((iteration + 1))
  printf '%s  pass %d\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$iteration"
  pnpm --filter @based/server exec vitest run --maxWorkers=1 \
    test/project-team-restart.test.ts test/project-queue.test.ts \
    test/project-team-questions.test.ts test/approval-scope.test.ts
  left=$((duration - SECONDS + start))
  if (( left <= 0 )); then break; fi
  if (( left > 60 )); then sleep 60; else sleep "$left"; fi
done
printf 'Passed %d cycles in %d seconds. External actions simulated.\n' "$iteration" "$((SECONDS - start))"
