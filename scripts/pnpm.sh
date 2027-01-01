#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# pnpm und Node in den Versionen der CI, auch wenn auf der Maschine pnpm und corepack fehlen oder ein anderes Node
# läuft. Was schon passt, wird benutzt. Sonst landet pnpm (Version aus package.json) einmal im Cache, und pnpm holt
# Node von nodejs.org. Nichts davon kommt ins Repo.
#   usage: scripts/pnpm.sh <pnpm-Argumente …>      z. B. scripts/pnpm.sh --filter @based/core test
#          eval "$(scripts/pnpm.sh --env)"         setzt PATH und TMPDIR für die laufende Shell (danach genügt `pnpm`)
set -euo pipefail
NODE_VERSION=22.24.0 # dieselbe Hauptversion wie node-version in .github/workflows/ci.yml
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PNPM_VERSION="$(sed -n 's/.*"packageManager": "pnpm@\([0-9.]*\)".*/\1/p' "$ROOT/package.json")"
[[ -n "$PNPM_VERSION" ]] || { echo "pnpm.sh: packageManager fehlt in package.json" >&2; exit 1; }

# Außerhalb des Repos fragen: in ihm wechselt pnpm selbst auf die Version aus package.json.
if [[ "$(cd / && pnpm --version 2>/dev/null || true)" != "$PNPM_VERSION" ]]; then
  prefix="${BASED_TOOLS_CACHE:-$HOME/.cache/based-tools}/pnpm-$PNPM_VERSION"
  if [[ ! -x "$prefix/node_modules/.bin/pnpm" ]]; then
    command -v npm >/dev/null || { echo "pnpm.sh: weder pnpm $PNPM_VERSION noch npm gefunden. Erst Node installieren." >&2; exit 1; }
    echo "pnpm.sh: hole pnpm $PNPM_VERSION nach $prefix" >&2
    # Erst daneben einrichten: mehrere Arbeitsordner starten oft gleichzeitig.
    mkdir -p "$(dirname "$prefix")"
    fresh="$(mktemp -d "$prefix.XXXXXX")"
    npm install --prefix "$fresh" --no-audit --no-fund --silent "pnpm@$PNPM_VERSION" >&2
    if [[ -x "$prefix/node_modules/.bin/pnpm" ]]; then rm -rf "$fresh"; else rm -rf "$prefix"; mv "$fresh" "$prefix"; fi
  fi
  PATH="$prefix/node_modules/.bin:$PATH"
fi
if [[ "$(node --version 2>/dev/null || true)" != "v${NODE_VERSION%%.*}."* ]]; then
  node_bin="$(cd "$ROOT" && npm_config_use_node_version="$NODE_VERSION" pnpm exec node -p 'process.execPath' | tail -n 1)"
  [[ -x "$node_bin" ]] || { echo "pnpm.sh: Node $NODE_VERSION ließ sich nicht holen" >&2; exit 1; }
  PATH="$(dirname "$node_bin"):$PATH"
fi
export PATH
# macOS: /var ist ein Verweis auf /private/var. Server-Tests vergleichen aufgelöste Pfade und scheitern sonst.
if [[ "$OSTYPE" == darwin* && -d "${TMPDIR:-}" ]]; then TMPDIR="$(cd "$TMPDIR" && pwd -P)"; export TMPDIR; fi

if [[ "${1:-}" == "--env" ]]; then
  printf 'export PATH=%q\n' "$PATH"
  if [[ -n "${TMPDIR:-}" ]]; then printf 'export TMPDIR=%q\n' "$TMPDIR"; fi
  exit 0
fi
exec pnpm "$@"
