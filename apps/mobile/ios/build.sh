#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# Build for an iPhone without signing or modifying the developer account.
set -eu
cd "$(dirname "$0")"
case "${1:-}" in
  --reuse-web) ;;
  "") pnpm --filter @based/web build ;;
  *) echo "Usage: ./build.sh [--reuse-web]" >&2; exit 2 ;;
esac
./generate.sh
xcodebuild -project Based.xcodeproj -scheme Based -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$PWD/.build" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO COMPILER_INDEX_STORE_ENABLE=NO build
app="$PWD/.build/Build/Products/Release-iphoneos/Based.app"
for path in Based dist/index.html PlugIns/BasedShare.appex/BasedShare PlugIns/BasedActivity.appex/BasedActivity Watch/BasedWatch.app/BasedWatch \
            Watch/BasedWatch.app/PlugIns/BasedWatchComplication.appex/BasedWatchComplication; do
  test -s "$app/$path" || { echo "Missing $path" >&2; exit 1; }
done
cmp ../../web/dist/index.html "$app/dist/index.html"
printf 'Unsigned iOS bundle: %s\n' "$app"
