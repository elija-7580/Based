#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# UI-Tests im eigenen Simulator „Based UI“ (nie der, der gerade offen ist). Bilder: $BASED_PHOTOS oder .build/photos.
# Vorher `pnpm --filter @based/web build`. Nur einzelne Tests: BASED_TESTS="testChat testMail".
# Am iPad: BASED_SIMULATOR="iPad Air 11-inch (M3)" nimmt genau die Tests, die mit testPad beginnen. Die anderen meinen das iPhone.
# Am kleinsten iPhone mit größter Schrift: BASED_SIMULATOR="iPhone SE (3rd generation)" nimmt die Tests, die auf Largest enden.
# Nur hell oder dunkel: BASED_LOOKS=dark. Auf mehrere Rechner verteilt: BASED_PART=1/2 nimmt jeden zweiten Test ab dem ersten.
set -eu
# Ein roter Test bleibt rot, auch wenn `tee` seine Ausgabe mitschreibt.
set -o pipefail
cd "$(dirname "$0")"
photos=${BASED_PHOTOS:-$PWD/.build/photos}
bundle=$(sed -n "s/^ *BASED_BUNDLE_ID: *//p" project.yml)
type=${BASED_SIMULATOR:-iPhone 17 Pro}
# Die App spricht ihren Inhalt über einen festen Port an, und Simulatoren teilen sich die Ports des Mac.
if lsof -nP -iTCP:54781 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port 54781 is in use: Based is open in another simulator. Quit it there first." >&2
  exit 1
fi
# Mailserver und Modelle im Test sind dieselben Attrappen wie in den Browsertests (apps/web/e2e/mail-fake.ts, models-fake.ts). Node ab 22.18 liest TypeScript.
node --input-type=module -e '
import { writeFileSync } from "node:fs";
const { installMailFake } = await import(new URL("../../web/e2e/mail-fake.ts", "file://" + process.cwd() + "/"));
writeFileSync("UITests/mail.js", `(${installMailFake})({ accounts: 2, marks: true, invites: true, imageProxy: true, scheduled: true, correspondents: true });\n`);
const { installModelsFake } = await import(new URL("../../web/e2e/models-fake.ts", "file://" + process.cwd() + "/"));
writeFileSync("UITests/models.js", `(${installModelsFake})();\n`);
'
./generate.sh
xcodegen generate --spec uitests.yml
device=$(xcrun simctl create "Based UI" "$type")
trap 'xcrun simctl shutdown "$device" 2>/dev/null || true; xcrun simctl delete "$device"' EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b >/dev/null
xcrun simctl status_bar "$device" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
# Der Hinweis „Speed up your typing“ verdeckt auf einem frischen Gerät sonst die Tastatur.
xcrun simctl spawn "$device" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
run() {
  xcodebuild "$@" -project Based.xcodeproj -scheme BasedUITests -destination "id=$device" \
    -derivedDataPath "$PWD/.build/ui" -parallel-testing-enabled NO \
    CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO COMPILER_INDEX_STORE_ENABLE=NO
}
run build-for-testing
# Auf einem kalten Rechner (CI, 25. und 26.12.2026) antwortete der Simulator beim ersten Bild zu spät: „Timed out while
# requesting screenshot“. Auch der erste Start der App hält ihn auf (Webansicht, Grafik). Vor dem ersten Durchgang lief sie
# deshalb schon einmal, und zwei Bilder hintereinander kamen zügig.
app=.build/ui/Build/Products/Debug-iphonesimulator/Based.app
xcrun simctl install "$device" "$app"
xcrun simctl launch "$device" "$bundle" >/dev/null
warm=0; quick=0
until [ "$quick" -ge 2 ]; do
  warm=$((warm + 1))
  [ "$warm" -le 24 ] || { echo "The simulator delivers no picture." >&2; exit 1; }
  sleep 5
  before=$(date +%s)
  if xcrun simctl io "$device" screenshot "${TMPDIR:-/tmp}/based-ui-warm.png" >/dev/null 2>&1 && [ $(($(date +%s) - before)) -le 3 ]; then quick=$((quick + 1)); else quick=0; fi
done
xcrun simctl terminate "$device" "$bundle" 2>/dev/null || true
case "$type" in *iPad*) kind='/^testPad/!d' ;; *SE*) kind='/Largest$/!d' ;; *) kind='/^testPad/d' ;; esac
tests=$(printf '%s\n' ${BASED_TESTS:-$(sed -n 's/^ *func \(test[A-Za-z]*\)().*/\1/p' UITests/BasedUITests.swift | sed "$kind")} \
  | awk -v part="${BASED_PART:-1/1}" 'BEGIN { split(part, p, "/") } (NR - 1) % p[2] == p[1] - 1')
status=0
steps=${TMPDIR:-/tmp}/based-ui-steps.txt
for look in ${BASED_LOOKS:-light dark}; do
  xcrun simctl ui "$device" appearance "$look"
  # Dunkel zugleich mit „Reduce Transparency“: iOS legt dann Flächen und Linien hinter seine Leisten (Elijá, 27. 12. 2026).
  if [ "$look" = dark ]; then clear=true; else clear=false; fi
  xcrun simctl spawn "$device" defaults write com.apple.Accessibility EnhancedBackgroundContrastEnabled -bool "$clear"
  # Jeder Test beginnt mit einer frischen App: Was der vorige geöffnet, abgehakt oder gefragt hat, ließ sonst den nächsten scheitern.
  for test in $tests; do
    xcrun simctl uninstall "$device" "$bundle" 2>/dev/null || true
    TEST_RUNNER_BASED_LOOK=$look TEST_RUNNER_BASED_PHOTOS=$photos run test-without-building "-only-testing:BasedUITests/BasedUITests/$test" 2>&1 | tee "$steps" || {
      echo "FAILED: $test ($look)" >&2
      status=1
      # Jeder Griff des Tests mit seiner Zeit, sonst sieht man nicht, wann der verlorene Tipp kam.
      grep -E "^ *t = |error:" "$steps" | cut -c1-220 | tail -n 1500 > "$photos/$look-STEPS-$test.txt" || true
      # Stürzte sie ab, steht hier, womit („Terminating app“, „Fatal error“). Mit dem Simulator verschwindet das.
      xcrun simctl spawn "$device" log show --style compact --last 8m --predicate 'process == "Based" AND (messageType == fault OR eventMessage CONTAINS "Terminating app" OR eventMessage CONTAINS "Fatal error")' 2>/dev/null | tail -n 80 | cut -c1-3000 > "$photos/$look-FAULTS-$test.txt" || true
    }
    # Was die Hülle selbst als Fehler festhält (ein Tipp kam nicht an, Tasten kamen beim Zeichnen), auch wenn der Test grün war.
    xcrun simctl spawn "$device" log show --style compact --last 45m --predicate 'subsystem == "com.friedrich-ulrich.based.next" AND messageType == fault' 2>/dev/null | grep ' F ' | cut -c1-2400 > "$photos/$look-NOTES-$test.txt" || rm -f "$photos/$look-NOTES-$test.txt"
    # Nahm iOS einem Knopf den Tipp weg, sagt nur das volle Protokoll dieses Augenblicks, wer es war (App oder SpringBoard).
    lost=$(grep -E 'Touch cancelled .*Button|Swipe cancelled' "$photos/$look-NOTES-$test.txt" 2>/dev/null | head -n 1 | cut -c1-19 || true)
    [ -z "$lost" ] || xcrun simctl spawn "$device" log show --style compact --info --debug --start "$(date -j -v-1S -f '%Y-%m-%d %H:%M:%S' "$lost" '+%Y-%m-%d %H:%M:%S')" --end "$(date -j -v+1S -f '%Y-%m-%d %H:%M:%S' "$lost" '+%Y-%m-%d %H:%M:%S')" --predicate 'process IN {"Based", "SpringBoard", "backboardd"} AND NOT subsystem BEGINSWITH "com.apple.network"' 2>/dev/null | cut -c1-400 | head -n 3000 > "$photos/$look-LOST-$test.txt" || true
  done
done
exit "$status"
