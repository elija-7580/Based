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
    git clone --quiet "$(git -C "$HERE" remote get-url origin)" "$SRC"
  fi
  git -C "$SRC" fetch --quiet origin
  git -C "$SRC" checkout --quiet --force --detach "$REF"
  git -C "$SRC" clean -fdxq -e node_modules -e target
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
  case "$cur" in fehlt) echo 0.1.1 ;; *) echo "0.1.$(( ${cur##*.} + 1 ))" ;; esac
}

build_mac() {
  local commit=$1 conf v
  v=$(next_version)
  say "baue $APP_NAME $v (${commit:0:8}) – dauert einige Minuten, Protokoll: $CACHE/build-mac.log"
  conf="$CACHE/tauri.local.json"
  printf '{"version":"%s","bundle":{"createUpdaterArtifacts":false}}\n' "$v" > "$conf"
  # Gestrippte Proc-Macro-Bibliotheken lädt dyld auf neuem macOS nicht („mis-aligned LINKEDIT string pool“).
  # /usr/bin zuerst: ein xattr aus pip kennt das „-cr“ nicht, mit dem Tauri das Bundle säubert.
  (cd "$SRC/apps/desktop" && PATH="/usr/bin:$PATH" CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP=false \
    pnpm exec tauri build --bundles app --config "$conf") > "$CACHE/build-mac.log" 2>&1 \
    || { tail -n 30 "$CACHE/build-mac.log" >&2; die "Build der Mac-App fehlgeschlagen"; }
}

build_web() {
  [ -f "$SRC/apps/web/dist/index.html" ] && return 0   # schon vom Mac-Build mitgebaut
  say "baue Web-App"
  (cd "$SRC" && pnpm --filter @based/web build) > "$CACHE/build-web.log" 2>&1 \
    || { tail -n 30 "$CACHE/build-web.log" >&2; die "Build der Web-App fehlgeschlagen"; }
}

update_server() {
  local commit=$1 tmp inc rc=0
  need_host
  remote true || die "ssh $HOST geht nicht"
  tmp=$(mktemp -d)
  git -C "$SRC" archive --format=tar.gz -o "$tmp/source.tar.gz" "$commit"
  tar -C "$SRC/apps/web/dist" -czf "$tmp/web.tar.gz" .
  inc="/tmp/based-update-$commit"
  say "lade nach $HOST hoch"
  remote "rm -rf '$inc' && mkdir -m 700 '$inc'"
  scp -q -o BatchMode=yes "$tmp/source.tar.gz" "$tmp/web.tar.gz" "$HOST:$inc/"
  rm -rf "$tmp"
  say "aktualisiere den Server"
  remote_script "$HERE/deploy/update-server" update --dir "$RDIR" --commit "$commit" \
    --source "$inc/source.tar.gz" --web "$inc/web.tar.gz" $FORCE || rc=$?
  remote "rm -rf '$inc'" || true
  [ $rc = 0 ] || die "Server-Update fehlgeschlagen (Details oben, Protokoll $RDIR/update.log)"
  if [ -n "$WEB_URL" ]; then
    curl -fsS --max-time 15 "$WEB_URL" | grep -q '<script' || die "Web-App unter $WEB_URL antwortet nicht"
    say "Web-App antwortet ($WEB_URL)"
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
  bk="$STATE/backups/$(date +%F-%H%M%S)"
  mkdir -p "$bk"
  for d in "${DATA_DIRS[@]}"; do if [ -d "$d" ]; then cp -cR "$d" "$bk/"; fi; done
  say "App-Daten gesichert: $bk"
  ls -1dt "$STATE"/backups/* | tail -n +$((KEEP + 1)) | while read -r old; do rm -rf -- "$old"; done
}

start_app() {
  open "$APP"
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
  quit_app
  backup_mac_data
  mkdir -p "$STATE/previous"
  rm -rf "$STATE/previous/$APP_NAME.app"
  if [ -d "$APP" ]; then mv "$APP" "$STATE/previous/$APP_NAME.app"; fi
  ditto "$new" "$APP"
  v=$(app_version)
  if ! start_app; then
    say "neue App startet nicht – setze die alte zurück"
    rm -rf "$APP" && mv "$STATE/previous/$APP_NAME.app" "$APP" && open "$APP"
    die "$APP_NAME $v startet nicht; die vorherige Version läuft wieder"
  fi
  printf '{"commit":"%s","version":"%s","time":"%s"}\n' "$commit" "$v" "$(date -Iseconds)" > "$STATE/mac.json"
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
  git -C "$HERE" fetch --quiet origin 2>/dev/null || true
  echo "main:     $(git -C "$HERE" rev-parse --short origin/main)  $(git -C "$HERE" log -1 --format=%s origin/main | cut -c1-70)"
  echo "Mac-App:  $(app_version)  $(cat "$STATE/mac.json" 2>/dev/null)"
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

run_update() {
  local commit
  commit=$(prepare_source)
  say "Stand: ${commit:0:8} ($REF)  $(git -C "$SRC" log -1 --format=%s | cut -c1-70)"
  if [ -z "$FORCE" ] && [ "$CMD" = mac ] && [ "$(mac_commit)" = "$commit" ]; then
    say "$APP_NAME ist schon auf ${commit:0:8}"; return 0
  fi
  install_deps
  if [ "$CMD" != server ]; then build_mac "$commit"; fi
  if [ "$CMD" != mac ]; then build_web; update_server "$commit"; fi
  if [ "$CMD" != server ]; then update_mac "$commit"; fi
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
