#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# UI-Tests im eigenen Simulator „Based UI“ (nie der, der gerade offen ist). Bilder: $BASED_PHOTOS oder .build/photos.
# Vorher `pnpm --filter @based/web build`.
set -eu
cd "$(dirname "$0")"
photos=${BASED_PHOTOS:-$PWD/.build/photos}
type=${BASED_SIMULATOR:-iPhone 17 Pro}
./generate.sh
xcodegen generate --spec uitests.yml
device=$(xcrun simctl create "Based UI" "$type")
trap 'xcrun simctl shutdown "$device" 2>/dev/null || true; xcrun simctl delete "$device"' EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b >/dev/null
xcrun simctl status_bar "$device" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
TEST_RUNNER_BASED_PHOTOS=$photos xcodebuild test -project Based.xcodeproj -scheme BasedUITests \
  -destination "id=$device" -derivedDataPath "$PWD/.build/ui" -parallel-testing-enabled NO \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO COMPILER_INDEX_STORE_ENABLE=NO
