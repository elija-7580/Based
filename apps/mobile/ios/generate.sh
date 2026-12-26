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
# Der Startbildschirm hat den Grund der App (phone-ground), sonst blitzt er davor weiß oder schwarz auf.
ground=App/Assets.xcassets/LaunchGround.colorset
mkdir -p "$ground"
printf '%s\n' '{"colors":[{"idiom":"universal","color":{"color-space":"srgb","components":{"red":"0xF7","green":"0xF7","blue":"0xF6","alpha":"1.000"}}},{"idiom":"universal","appearances":[{"appearance":"luminosity","value":"dark"}],"color":{"color-space":"srgb","components":{"red":"0x14","green":"0x15","blue":"0x17","alpha":"1.000"}}}],"info":{"author":"xcode","version":1}}' > "$ground/Contents.json"
xcodegen generate
