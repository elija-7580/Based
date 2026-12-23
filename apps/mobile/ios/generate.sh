#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
set -eu
cd "$(dirname "$0")"
if [ ! -f ../../web/dist/index.html ]; then
  echo "Build the web workspace first with pnpm --filter @based/web build." >&2
  exit 1
fi
icon=App/Assets.xcassets/AppIcon.appiconset
mkdir -p "$icon"
cp ../src-tauri/icons/icon.png "$icon/icon.png"
cp ../src-tauri/icons/icon-dark.png "$icon/icon-dark.png"
printf '%s\n' '{"info":{"author":"xcode","version":1}}' > App/Assets.xcassets/Contents.json
printf '%s\n' '{"images":[{"filename":"icon.png","idiom":"universal","platform":"ios","size":"1024x1024"},{"appearances":[{"appearance":"luminosity","value":"dark"}],"filename":"icon-dark.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}' > "$icon/Contents.json"
xcodegen generate
