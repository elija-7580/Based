#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Based mit einem Befehl aktualisieren: eigener Server (Docker, per ssh) und die Mac-App „Based Next“.
#
#   scripts/update.sh                 # beides auf origin/main
#   scripts/update.sh server | mac    # nur eins davon
#   scripts/update.sh status          # was wo läuft
#   scripts/update.sh rollback-server | rollback-mac
#   scripts/update.sh shortcut        # legt „Based aktualisieren“ in ~/Applications an (Doppelklick)
#   Optionen: --ref <git-ref> (Standard origin/main), --force (auch wenn der Stand schon läuft)
#
# Einstellungen in ~/.config/based/update.env (alle optional außer dem Server):
#   BASED_UPDATE_HOST=mein-server         # ssh-Ziel, root oder ein Nutzer mit sudo ohne Passwort
#   BASED_UPDATE_DIR=/opt/based-server    # Ordner mit docker-compose.yml, .env und src/
#   BASED_UPDATE_WEB_URL=https://…        # Adresse der Web-App, wird nach dem Update abgerufen
#   BASED_UPDATE_SIGN_IDENTITY=…          # Zertifikat für die Mac-App; sonst das erste passende im Schlüsselbund
#
# Gebaut wird in einer eigenen Kopie des Repos (~/Library/Caches/based-update/src), nie im Arbeitsordner.
# Vor dem Austausch: Server sichert seine Daten (deploy/update-server.sh), der Mac klont die App-Daten (APFS, kostet
# keinen Platz) und behält die alte App. Danach wird geprüft; schlägt der Server fehl, geht er selbst zurück.
set -euo pipefail

CONF=${BASED_UPDATE_CONF:-$HOME/.config/based/update.env}
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"
HOST=${BASED_UPDATE_HOST:-}
RDIR=${BASED_UPDATE_DIR:-/opt/based-server}
WEB_URL=${BASED_UPDATE_WEB_URL:-}
APP_NAME="Based Next"
APP="/Applications/$APP_NAME.app"
STATE="$HOME/Library/Application Support/based-update"
CACHE="$HOME/Library/Caches/based-update"
SRC="$CACHE/src"
DATA_DIRS=("$HOME/Library/Application Support/com.friedrich-ulrich.based.next" "$HOME/Library/WebKit/com.friedrich-ulrich.based.next")
KEEP=3
HERE="$(cd "$(dirname "$0")/.." && pwd)"

CMD=all REF=origin/main FORCE=""
while [ $# -gt 0 ]; do
  case "$1" in
    all|server|mac|status|rollback-server|rollback-mac|shortcut) CMD=$1; shift ;;
    --ref) REF=$2; shift 2 ;;
    --force) FORCE=--force; shift ;;
    -h|--help) sed -n '5,13p' "$0"; exit 0 ;;
    *) echo "unbekannt: $1 (scripts/update.sh --help)" >&2; exit 2 ;;
  esac
done

say() { printf '\033[1m▸ %s\033[0m\n' "$*" >&2; }
notify() { osascript -e "display notification \"$1\" with title \"Based\"" >/dev/null 2>&1 || true; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; notify "Update fehlgeschlagen: $*"; exit 1; }
need_host() { [ -n "$HOST" ] || die "kein Server eingestellt: BASED_UPDATE_HOST=… in $CONF"; }
remote() { need_host; ssh -o BatchMode=yes "$HOST" "$@"; }
# Führt deploy/update-server.sh auf dem Server als root aus (direkt oder per sudo -n); das Skript kommt über stdin.
remote_script() {
  local script="$1.sh" args; shift
  args=$(printf '%q ' "$@")
  remote "f=\$(mktemp) && cat > \"\$f\" && if [ \"\$(id -u)\" = 0 ]; then bash \"\$f\" $args; else sudo -n bash \"\$f\" $args; fi; rc=\$?; rm -f \"\$f\"; exit \$rc" \
    < "$script"
}
pnpm() { npx --yes "pnpm@$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' "$SRC/package.json")" "$@"; }
built_app() { echo "$SRC/apps/desktop/src-tauri/target/release/bundle/macos/$APP_NAME.app"; }
app_version() { defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || echo fehlt; }

# Eigene Kopie des Repos auf den gewünschten Stand bringen; gibt den Commit aus.
prepare_source() {
  mkdir -p "$CACHE"
  if [ ! -d "$SRC/.git" ]; then
    say "lege Build-Kopie an ($SRC)"
    git clone --quiet "$(git -C "$HERE" remote get-url origin)" "$SRC" || die "Quelle nicht geladen"
  fi
  # Jeden Schritt einzeln prüfen: in $(…) bricht bash bei Fehlern nicht von selbst ab und baute sonst den alten Stand.
  git -C "$SRC" fetch --quiet origin || die "neuer Stand nicht geladen (git fetch)"
  git -C "$SRC" checkout --quiet --force --detach "$REF" || die "Stand $REF nicht gefunden"
  git -C "$SRC" clean -fdxq -e node_modules -e target || die "Build-Kopie nicht aufgeräumt ($SRC)"
  git -C "$SRC" rev-parse HEAD
}

install_deps() {
  local lock; lock=$(git -C "$SRC" rev-parse HEAD:pnpm-lock.yaml)
  [ "$(cat "$CACHE/.deps" 2>/dev/null)" = "$lock" ] && return 0
  say "installiere Abhängigkeiten"
  (cd "$SRC" && pnpm install --frozen-lockfile) > "$CACHE/install.log" 2>&1 \
    || { tail -n 30 "$CACHE/install.log" >&2; die "pnpm install fehlgeschlagen"; }
  echo "$lock" > "$CACHE/.deps"
}

# Nächste Versionsnummer: eine über der installierten App (der Updater der App erkennt so den neueren Stand).
next_version() {
  local cur; cur=$(app_version)
  cur=${cur%%[+-]*}   # eigene Bauten heißen z. B. 0.1.466+login.2; gezählt wird nur 0.1.466
  case "$cur" in fehlt) echo 0.1.1 ;; *) echo "0.1.$(( ${cur##*.} + 1 ))" ;; esac
}

# Zertifikat zum Signieren (Fingerabdruck) oder „-“ für ad hoc. Ohne feste Signatur hält macOS jeden Bau für eine
# fremde App: Der Schlüsselbund fragt nach jedem Update nach dem Passwort („WebCrypto Master Key“), und Freigaben wie
# das Mikrofon gelten nicht weiter. Developer ID zuerst, sonst Apple Development.
sign_identity() {
  local all kind id
  if [ -n "${BASED_UPDATE_SIGN_IDENTITY:-}" ]; then echo "$BASED_UPDATE_SIGN_IDENTITY"; return; fi
  all=$(security find-identity -v -p codesigning 2>/dev/null || true)
  for kind in "Developer ID Application" "Apple Development"; do
    id=$(awk -v kind="\"$kind: " 'index($0, kind) && !found {print $2; found=1}' <<< "$all")
    if [ -n "$id" ]; then echo "$id"; return; fi
  done
  echo "-"
}

build_mac() {
  local commit=$1 conf v id
  v=$(next_version)
  id=$(sign_identity)
  [ "$id" != "-" ] || say "kein Zertifikat zum Signieren gefunden – macOS fragt nach diesem Update wieder nach dem Schlüsselbund"
  say "baue $APP_NAME $v (${commit:0:8}) – dauert einige Minuten, Protokoll: $CACHE/build-mac.log"
  conf="$CACHE/tauri.local.json"
  printf '{"version":"%s","bundle":{"createUpdaterArtifacts":false,"macOS":{"signingIdentity":"%s"}}}\n' "$v" "$id" > "$conf"
  # Gestrippte Proc-Macro-Bibliotheken lädt dyld auf neuem macOS nicht („mis-aligned LINKEDIT string pool“).
  # /usr/bin zuerst: ein xattr aus pip kennt das „-cr“ nicht, mit dem Tauri das Bundle säubert.
  (cd "$SRC/apps/desktop" && PATH="/usr/bin:$PATH" CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP=false \
    BASED_SIGN_NODE=1 APPLE_SIGNING_IDENTITY="$id" \
    pnpm exec tauri build --bundles app --config "$conf") > "$CACHE/build-mac.log" 2>&1 \
    || { tail -n 30 "$CACHE/build-mac.log" >&2; die "Build der Mac-App fehlgeschlagen"; }
}

build_web() {
  [ -f "$SRC/apps/web/dist/index.html" ] && return 0   # schon vom Mac-Build mitgebaut
  say "baue Web-App"
  (cd "$SRC" && pnpm --filter @based/web build) > "$CACHE/build-web.log" 2>&1 \
    || { tail -n 30 "$CACHE/build-web.log" >&2; die "Build der Web-App fehlgeschlagen"; }
}

# Antwortet die Web-App, und liefert sie den gerade gebauten Stand (gleiches Einstiegsskript) statt eines alten?
check_web() {
  local entry served
  entry=$(grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' "$1" | head -n1) || die "kein Einstiegsskript in $1"
  served=$(curl -fsS --max-time 15 -H 'Cache-Control: no-cache' "$WEB_URL") || die "Web-App unter $WEB_URL antwortet nicht"
  case "$served" in *"$entry"*) ;; *) die "Web-App unter $WEB_URL liefert noch einen alten Stand" ;; esac
}

update_server() {
  local commit=$1 tmp inc rc=0
  need_host
  remote true || die "ssh $HOST geht nicht"
  tmp=$(mktemp -d)
  git -C "$SRC" archive --format=tar.gz -o "$tmp/source.tar.gz" "$commit"
  tar -C "$SRC/apps/web/dist" -czf "$tmp/web.tar.gz" .
  inc=$(remote 'mktemp -d /tmp/based-update-XXXXXXXXXX')
  [[ "$inc" =~ ^/tmp/based-update-[a-zA-Z0-9]+$ ]] || die "ungültiges temporäres Verzeichnis"
  say "lade nach $HOST hoch"
  scp -q -o BatchMode=yes "$tmp/source.tar.gz" "$tmp/web.tar.gz" "$HOST:$inc/"
  rm -rf "$tmp"
  say "aktualisiere den Server"
  remote_script "$HERE/deploy/update-server" update --dir "$RDIR" --commit "$commit" \
    --source "$inc/source.tar.gz" --web "$inc/web.tar.gz" $FORCE || rc=$?
  remote "rm -rf '$inc'" || true
  [ $rc = 0 ] || die "Server-Update fehlgeschlagen (Details oben, Protokoll $RDIR/update.log)"
  if [ -n "$WEB_URL" ]; then
    check_web "$SRC/apps/web/dist/index.html"
    say "Web-App liefert den neuen Stand ($WEB_URL)"
  fi
}

app_running() { pgrep -f "$APP/Contents/MacOS/" >/dev/null 2>&1; }

quit_app() {
  app_running || return 0
  say "beende $APP_NAME"
  osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do app_running || return 0; sleep 1; done
  die "$APP_NAME lässt sich nicht beenden – bitte selbst schließen und noch einmal starten"
}

# App-Daten vor dem Austausch klonen (APFS: sofort, belegt erst Platz, wenn sich etwas ändert).
backup_mac_data() {
  local bk d
  mkdir -p "$STATE/backups"
  bk=$(mktemp -d "$STATE/backups/$(date +%F-%H%M%S).XXXXXXXXXX")
  # Both directories have the same bundle identifier. Preserve their distinct Library parents.
  for d in "${DATA_DIRS[@]}"; do
    if [ -d "$d" ]; then
      local parent
      parent=$(basename "$(dirname "$d")")
      mkdir -p "$bk/$parent"
      cp -cR "$d" "$bk/$parent/"
    fi
  done
  say "App-Daten gesichert: $bk"
  ls -1dt "$STATE"/backups/* | tail -n +$((KEEP + 1)) | while read -r old; do rm -rf -- "$old"; done
}

start_app() {
  open "$APP" || return 1
  for _ in $(seq 1 20); do app_running && return 0; sleep 1; done
  return 1
}

mac_commit() { sed -n 's/.*"commit":"\([^"]*\)".*/\1/p' "$STATE/mac.json" 2>/dev/null; }

update_mac() {
  local commit=$1 new v
  new=$(built_app)
  [ -d "$new" ] || die "keine gebaute App unter $new"
  say "prüfe die neue App"
  node "$SRC/apps/desktop/scripts/verify-app.mjs" "$new" --expect "$(uname -m)" > "$CACHE/verify.log" 2>&1 \
    || { tail -n 20 "$CACHE/verify.log" >&2; die "die neue App besteht die Prüfung nicht – nichts ersetzt"; }
  # Keep the staging path available to EXIT even after the function has unwound.
  stage=$(mktemp -d "/Applications/.based-update.XXXXXXXXXX")
  # A failed restore must never remove the only remaining copy of the old app.
  trap 'if [ ! -e "$stage/current.app" ]; then rm -rf -- "$stage"; fi' EXIT
  if ! ditto "$new" "$stage/$APP_NAME.app"; then
    die "App konnte nicht kopiert werden, bisherige Installation unverändert"
  fi
  quit_app
  backup_mac_data
  mkdir -p "$STATE/previous"
  if [ -d "$APP" ]; then mv "$APP" "$stage/current.app"; fi
  if ! mv "$stage/$APP_NAME.app" "$APP" || ! start_app; then
    if [ -d "$stage/current.app" ]; then
      say "Installation fehlgeschlagen – setze die alte App zurück"
      if [ -e "$APP" ]; then mv "$APP" "$stage/failed.app"; fi
      mv "$stage/current.app" "$APP"
      start_app || die "auch die vorherige Version startet nicht, Sicherung unter $STATE/backups"
      die "Installation fehlgeschlagen, die vorherige Version läuft wieder"
    fi
    if [ -e "$APP" ]; then mv "$APP" "$stage/failed.app"; fi
    die "App startet nicht, keine frühere Installation vorhanden"
  fi
  if [ -d "$stage/current.app" ]; then
    rm -rf "$STATE/previous/$APP_NAME.app"
    mv "$stage/current.app" "$STATE/previous/$APP_NAME.app"
  fi
  rmdir "$stage"
  trap - EXIT
  v=$(app_version)
  printf '{"commit":"%s","version":"%s","time":"%s"}\n' "$commit" "$v" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATE/mac.json"
  say "$APP_NAME $v läuft (${commit:0:8})"
}

rollback_mac() {
  [ -d "$STATE/previous/$APP_NAME.app" ] || die "keine vorherige App vorhanden"
  quit_app
  rm -rf "$STATE/previous/$APP_NAME.swap"
  mv "$APP" "$STATE/previous/$APP_NAME.swap"
  mv "$STATE/previous/$APP_NAME.app" "$APP"
  mv "$STATE/previous/$APP_NAME.swap" "$STATE/previous/$APP_NAME.app"
  start_app || die "die vorherige App startet nicht"
  rm -f "$STATE/mac.json"
  say "$APP_NAME $(app_version) läuft wieder (Daten unverändert; Sicherungen in $STATE/backups)"
}

status() {
  git -C "$HERE" fetch --quiet origin main || die "aktuelles main konnte nicht abgerufen werden"
  echo "main:     $(git -C "$HERE" rev-parse --short origin/main)  $(git -C "$HERE" log -1 --format=%s origin/main | cut -c1-70)"
  echo "Mac-App:  $(app_version)  $(cat "$STATE/mac.json" 2>/dev/null || true)"
  echo "Lokal:    $(local_free_gb) GB frei"
  [ -n "$HOST" ] || return 0
  echo "Server ($HOST):"
  remote_script "$HERE/deploy/update-server" status --dir "$RDIR" | sed 's/^/  /'
}

shortcut() {
  local f="$HOME/Applications/Based aktualisieren.command"
  mkdir -p "$HOME/Applications"
  printf '#!/bin/bash\n"%s/scripts/update.sh" all\necho\nread -r -p "Fertig. Enter schließt das Fenster." _\n' "$HERE" > "$f"
  chmod +x "$f"
  say "angelegt: $f (Doppelklick startet das Update im Terminal)"
}

local_free_gb() {
  df -Pk "$HOME" | awk 'END {print int($4/1048576)}'
}

run_update() {
  local commit mac_needed=1
  if [ "$CMD" != server ]; then
    [ "$(uname -s)" = Darwin ] || die "die Mac-App kann nur auf macOS installiert werden"
  fi
  if [ "$CMD" != mac ]; then need_host; fi
  [ "$(local_free_gb)" -ge 5 ] || die "mindestens 5 GB lokal für den Build freigeben"
  commit=$(prepare_source)
  say "Stand: ${commit:0:8} ($REF)  $(git -C "$SRC" log -1 --format=%s | cut -c1-70)"
  if [ -z "$FORCE" ] && [ "$CMD" != server ] && [ -d "$APP" ] && [ "$(mac_commit)" = "$commit" ]; then
    say "$APP_NAME ist schon auf ${commit:0:8}"
    if [ "$CMD" = mac ]; then return 0; fi
    mac_needed=0
  fi
  install_deps
  if [ "$CMD" != server ] && [ "$mac_needed" = 1 ]; then build_mac "$commit"; fi
  if [ "$CMD" != mac ]; then build_web; update_server "$commit"; fi
  if [ "$CMD" != server ] && [ "$mac_needed" = 1 ]; then update_mac "$commit"; fi
  notify "Update auf ${commit:0:8} fertig"
  say "fertig"
}

case "$CMD" in
  status) status ;;
  shortcut) shortcut ;;
  rollback-server) remote_script "$HERE/deploy/update-server" rollback --dir "$RDIR"; notify "Server zurückgesetzt" ;;
  rollback-mac) rollback_mac ;;
  all|server|mac) run_update ;;
esac
