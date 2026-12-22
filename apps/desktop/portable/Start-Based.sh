#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1 || ! node -e 'const [major,minor] = process.versions.node.split(".").map(Number); if (major < 22 || (major === 22 && minor < 13)) process.exit(1); require("node:sqlite")' >/dev/null 2>&1; then
  echo "Install Node.js 22.13 or newer with node:sqlite." >&2
  exit 1
fi
if ! node -e 'const key = process.platform+"-"+process.arch; process.exit(require("node:fs").existsSync("./server/node_modules/@homebridge/node-pty-prebuilt-multiarch/prebuilds/"+key+"/pty.node") ? 0 : 1)'; then
  echo "Unpack the Based package for your system: macOS or Linux, x64 or ARM64." >&2
  exit 1
fi
exec node ./based-local.mjs "$@"
