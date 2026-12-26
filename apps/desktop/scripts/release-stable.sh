#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# „Based Notes“ (stabil) bauen: .github/workflows/release.yml auf einem Mac-Rechner von GitHub.
#   release-stable.sh build   → „Based Notes.app“, universell, Developer ID, notarisiert, mit Update-Paket
#   release-stable.sh dmg     → dist/: Based-Notes.dmg (signiert, notarisiert, geheftet), Update-Paket, latest.json
# Anders als bei Based Next und der Beta gibt es kein Ausweichen auf „ad hoc“: Fehlt ein Secret oder lehnt Apple ab,
# bricht es ab. Diese App laden fremde Leute, sie muss sich ohne Warnung öffnen und selbst aktualisieren können.
set -euo pipefail
cd "$(dirname "$0")/../../.."

APP_NAME="Based Notes"
TARGET=universal-apple-darwin
BUNDLE="apps/desktop/src-tauri/target/$TARGET/release/bundle/macos"
: "${V:?Version fehlt (V=1.2.3)}" "${RUNNER_TEMP:?}"

need() {
  local name missing=0
  for name in "$@"; do
    [ -n "${!name:-}" ] || { echo "::error::Secret $name fehlt – eine Version für alle muss signiert und notarisiert sein (docs/desktop.md)."; missing=1; }
  done
  [ "$missing" = 0 ] || exit 1
}
need TAURI_SIGNING_PRIVATE_KEY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_SIGNING_IDENTITY APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_P8

P8="$RUNNER_TEMP/AuthKey_${APPLE_API_KEY}.p8"
KC=""
clean() {
  rm -f "$P8" "$RUNNER_TEMP/dmg-cert.p12"
  [ -z "$KC" ] || security delete-keychain "$KC" || true
}
trap clean EXIT
(umask 077; printf '%s' "$APPLE_API_KEY_P8" > "$P8")

build() {
  local conf="$RUNNER_TEMP/tauri.stable.json"
  jq --arg v "$V" --arg id "$APPLE_SIGNING_IDENTITY" \
    '. * {version:$v, bundle:{createUpdaterArtifacts:true, macOS:{signingIdentity:$id}}}' \
    apps/desktop/src-tauri/tauri.stable.conf.json > "$conf"
  # Kanal für die Web-App (shell/beta.ts); Node, whisper-cli und node-pty vor dem Bundle signieren (BSD-433).
  export BASED_CHANNEL=stable BASED_SIGN_NODE=1 APPLE_API_KEY_PATH="$P8"
  (cd apps/desktop && pnpm exec tauri build --target "$TARGET" --bundles app --config "$conf")
  local app="$BUNDLE/$APP_NAME.app"
  lipo -archs "$app/Contents/MacOS/"*
  bash scripts/check-mac-signature.sh "$app"
  xcrun stapler validate "$app"
  node apps/desktop/scripts/verify-app.mjs "$app"
}

dmg() {
  local out=dist/Based-Notes.dmg kcp i
  mkdir -p dist "$RUNNER_TEMP/dmg"
  ditto "$BUNDLE/$APP_NAME.app" "$RUNNER_TEMP/dmg/$APP_NAME.app"
  ln -s /Applications "$RUNNER_TEMP/dmg/Applications"
  hdiutil create -volname "$APP_NAME" -srcfolder "$RUNNER_TEMP/dmg" -ov -format UDZO "$out"
  # Eine frisch geschriebene DMG ist kurz gesperrt („Resource temporarily unavailable“): bis zu 5 Versuche.
  for i in 1 2 3 4 5; do
    hdiutil verify "$out" && break
    [ "$i" != 5 ] || exit 1
    sleep 5
  done

  # Eigener Schlüsselbund: der des Build-Schritts ist weg.
  KC="$RUNNER_TEMP/based-dmg.keychain-db"; kcp="$(openssl rand -hex 16)"
  (umask 077; printf '%s' "$APPLE_CERTIFICATE" | base64 --decode > "$RUNNER_TEMP/dmg-cert.p12")
  security create-keychain -p "$kcp" "$KC"
  security set-keychain-settings -lut 3600 "$KC"
  security unlock-keychain -p "$kcp" "$KC"
  security import "$RUNNER_TEMP/dmg-cert.p12" -k "$KC" -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$kcp" "$KC" > /dev/null
  # shellcheck disable=SC2046 # mehrere Schlüsselbunde sind mehrere Argumente
  security list-keychains -d user -s "$KC" $(security list-keychains -d user | tr -d '"')
  codesign --force --sign "$APPLE_SIGNING_IDENTITY" --timestamp --keychain "$KC" "$out"
  xcrun notarytool submit "$out" --key "$P8" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" --wait --timeout 20m
  xcrun stapler staple "$out"
  spctl -a -t open --context context:primary-signature -vv "$out"

  cp "$BUNDLE/$APP_NAME.app.tar.gz" dist/Based-Notes.app.tar.gz
  cp "$BUNDLE/$APP_NAME.app.tar.gz.sig" dist/Based-Notes.app.tar.gz.sig
  # Ein universelles Paket für beide Architekturen.
  jq -n --arg v "$V" --arg sig "$(cat dist/Based-Notes.app.tar.gz.sig)" --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --arg url "https://github.com/${GITHUB_REPOSITORY}/releases/download/stable-v$V/Based-Notes.app.tar.gz" \
    --arg notes "$(node apps/desktop/scripts/beta-notes.mjs docs/releases/RELEASE_NOTES.md --short)" \
    '{version:$v, notes:$notes, pub_date:$date, platforms:{
       "darwin-aarch64":{signature:$sig,url:$url},
       "darwin-x86_64":{signature:$sig,url:$url}}}' > dist/latest.json
  cat dist/latest.json
}

case "${1:-}" in
  build) build ;;
  dmg) dmg ;;
  *) echo "usage: V=1.2.3 release-stable.sh build|dmg" >&2; exit 2 ;;
esac
