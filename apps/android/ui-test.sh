#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# Bedient die App im laufenden Emulator (oder am angesteckten Gerät), hell und dunkel. Vorher `pnpm --filter @based/web build`
# mit BASED_AI_DEFAULT=on. Bilder: $BASED_PHOTOS. Nur einzelne Tests: BASED_TESTS="chat mail", nur ein Aussehen: BASED_LOOKS=dark.
set -euo pipefail
cd "$(dirname "$0")"
photos=${BASED_PHOTOS:-$PWD/build/photos}
app=com.friedrichulrich.based.next.debug
examples=app/src/debug/assets
mkdir -p "$examples" "$photos"
# Dieselben Beispiele und derselbe Mailserver wie am iPhone. Node ab 22.18 liest TypeScript.
node --input-type=module -e '
import { readFileSync, writeFileSync } from "node:fs";
const at = (path) => new URL(path, "file://" + process.cwd() + "/");
const { installMailFake } = await import(at("../web/e2e/mail-fake.ts"));
writeFileSync(at("app/src/debug/assets/mail.js"), `(${installMailFake})({ accounts: 2, marks: true, invites: true, imageProxy: true, scheduled: true, correspondents: true });\n`);
// Das Web liegt hinter den Schirmen von Compose und ist für den Test verborgen. Es meldet sich deshalb im Protokoll.
writeFileSync(at("app/src/debug/assets/seed.js"), readFileSync(at("../mobile/ios/UITests/seed.js"), "utf8")
  + "\nconst told = setInterval(() => { if (document.body.dataset.seeded === undefined) return; clearInterval(told); console.log(\"Examples ready\"); }, 200);\n");
'
gradle --no-daemon :app:assembleDebug :app:assembleDebugAndroidTest
[ "${1:-}" != build ] || exit 0
adb install -r -g app/build/outputs/apk/debug/app-debug.apk
adb install -r -g app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell "rm -rf /data/local/tmp/photos; mkdir -p /data/local/tmp/photos"
status=0
for look in ${BASED_LOOKS:-light dark}; do
  adb shell cmd uimode night "$([ "$look" = dark ] && echo yes || echo no)"
  for test in ${BASED_TESTS:-$(sed -n 's/^ *@Test fun \([a-zA-Z]*\)().*/\1/p' app/src/androidTest/java/com/friedrichulrich/based/BasedUITest.kt)}; do
    # Jeder Test beginnt mit einer leeren App.
    adb shell pm clear "$app" >/dev/null
    adb logcat -c || true
    echo "== $test ($look)"
    result=$(adb shell am instrument -w -e look "$look" -e class "com.friedrichulrich.based.BasedUITest#$test" "$app.test/androidx.test.runner.AndroidJUnitRunner" || true)
    if ! grep -q "^OK (" <<<"$result"; then
      echo "FAILED: $test ($look)"; head -40 <<<"$result"; status=1
      adb logcat -d -v time > "$photos/$look-$test.log" || true
    fi
  done
done
adb pull -q /data/local/tmp/photos/. "$photos" || true
exit "$status"
