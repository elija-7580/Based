#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Läuft auf dem Server als root, geschickt von der Mac-App (remote.mjs). $1 ist ein eigener Ordner mit:
#   params          sechs Zeilen: state|start, Ordner, neuer Commit, laufender Commit, SHA-256 von Quelle und Web-App
#   source.tar.gz, web.tar.gz   nur bei start
# Antwort in einer Zeile: BASED_STATE {…}, BASED_STARTED oder BASED_REFUSED <Grund>.
# start prüft alles noch einmal und gibt dann an deploy/update-server.sh aus dem geprüften Paket ab, losgelöst von dieser
# Verbindung: Die App darf danach schließen.
set -euo pipefail

WORK=$1
START_GRACE=60   # s zwischen Übergabe und der ersten Sperre von update-server.sh
LAUNCH_WAIT=10   # s, bis sich der Auftrag im Hintergrund gemeldet haben muss
{ read -r ACTION; read -r DIR; read -r COMMIT; read -r FROM; read -r SOURCE_SHA; read -r WEB_SHA; } < "$WORK/params"

refuse() { echo "BASED_REFUSED $1"; exit 0; }
is_commit() { [[ "$1" =~ ^[a-f0-9]{40}$ ]]; }
[[ "$DIR" =~ ^(/[A-Za-z0-9_][A-Za-z0-9._-]*)+$ ]] || refuse config-invalid

layout() {
  if [ ! -f "$DIR/docker-compose.yml" ]; then echo missing
  elif [ -d "$DIR/src" ] || [ -f "$DIR/.update-running" ]; then echo source
  elif grep -q '^BASED_VERSION=.' "$DIR/.env" 2>/dev/null; then echo package
  else echo missing; fi
}

# Solange .update-running liegt, nennt src/ einen ungeprüften Stand. Der alte steht in der Datei.
running_commit() {
  local c="" _
  if [ -f "$DIR/.update-running" ]; then read -r c _ < "$DIR/.update-running" || true
  else read -r c < "$DIR/src/.deployed-commit" || true; fi 2>/dev/null
  if is_commit "$c"; then echo "$c"; fi
}

# Hält gerade ein Update oder ein Zurückspielen die Sperre des Ordners?
locked() { ( exec 9< "$DIR"; if flock -n 9; then exit 1; fi ); }

# Gerade übergeben: update-server.sh hat die Sperre vielleicht noch nicht.
just_started() {
  local file="$DIR/.update-progress" line="" at
  read -r line < "$file" 2>/dev/null || true
  [[ "$line" = "running start "* ]] || return 1
  at=$(stat -c %Y "$file" 2>/dev/null || stat -f %m "$file" 2>/dev/null || echo 0)
  [ $(( $(date +%s) - at )) -lt "$START_GRACE" ]
}

# Kennungen der letzten Serverstarts: Damit erkennt die App, ob sie mit genau diesem Server verbunden ist.
boots() {
  local cid data id out=""
  cid=$(docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" ps -aq based 2>/dev/null | head -n1) || return 0
  [ -n "$cid" ] || return 0
  data=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$cid" 2>/dev/null) || return 0
  while read -r id; do
    [[ "$id" =~ ^[a-f0-9-]{36}$ ]] && out="$out${out:+,}\"$id\""
  done < <(sqlite3 -readonly "$data/based.sqlite" 'SELECT id FROM server_boots ORDER BY n DESC LIMIT 3' 2>/dev/null || true)
  echo "$out"
}

state() {
  local line active=false interrupted=false last step ids="" again=${1:-} running; running=$(running_commit)
  local form='^(running|done|failed) (start|backup|prepare|build|restart|clean) (-|unchanged|updated|returned|down) ([a-f0-9]{40}|-) ([a-f0-9]{40}|-) ([0-9]{1,12}) (-|space|settings)$'
  line="" last="" step=""
  read -r line < "$DIR/.update-progress" 2>/dev/null || true
  [[ "$line" =~ $form ]] || line=""
  if [ -n "$line" ]; then
    step=${BASH_REMATCH[2]}
    # Ohne .update-running ist der neue Stand gestartet und geprüft. Bricht das Skript erst beim Aufräumen ab, ist das
    # Update trotzdem fertig.
    if [ "${BASH_REMATCH[1]}" = running ] && [ "$running" = "${BASH_REMATCH[5]}" ] && [ ! -f "$DIR/.update-running" ] && ! locked; then
      line=""
      last="{\"state\":\"done\",\"outcome\":\"updated\",\"from\":\"${BASH_REMATCH[4]}\",\"to\":\"${BASH_REMATCH[5]}\",\"at\":$((10#${BASH_REMATCH[6]})),\"reason\":\"-\"}"
    else
      last="{\"state\":\"${BASH_REMATCH[1]}\",\"outcome\":\"${BASH_REMATCH[3]}\",\"from\":\"${BASH_REMATCH[4]}\",\"to\":\"${BASH_REMATCH[5]}\",\"at\":$((10#${BASH_REMATCH[6]})),\"reason\":\"${BASH_REMATCH[7]}\"}"
    fi
  fi
  if [[ "$line" = running* ]] || [ -f "$DIR/.update-running" ]; then
    if locked || just_started; then active=true
    # Vielleicht wurde es zwischen Lesen und Prüfen der Sperre gerade fertig: einmal neu lesen.
    elif [ -z "$again" ]; then state again; return
    else interrupted=true; fi
  fi
  [ "$active" = true ] || ids=$(boots)
  printf 'BASED_STATE {"layout":"%s","commit":"%s","active":%s,"interrupted":%s,"step":"%s","boots":[%s]%s}\n' \
    "$(layout)" "$running" "$active" "$interrupted" "$step" "$ids" "${last:+,\"last\":$last}"
}

give_up() { rm -rf -- "$1"; refuse "$2"; }

undo_progress() {
  if [ -f "$1/progress.before" ]; then mv -f "$1/progress.before" "$DIR/.update-progress"; else rm -f "$DIR/.update-progress"; fi
}

# Startet run.sh losgelöst und wartet, bis es läuft (oder schon fertig ist und seinen Ordner weggeräumt hat).
launch() {
  local stage=$1 i
  # systemd hält den Auftrag auch dann am Leben, wenn es beim Abmelden alle Prozesse des Nutzers beendet.
  if [ -d /run/systemd/system ] && command -v systemd-run >/dev/null; then
    systemd-run --quiet --collect --setenv=PATH="$PATH" --setenv=HOME="${HOME:-/root}" bash "$stage/run.sh" "$stage" "$DIR" "$COMMIT" || return 1
  else
    setsid nohup bash "$stage/run.sh" "$stage" "$DIR" "$COMMIT" </dev/null >/dev/null 2>&1 &
  fi
  for ((i = 0; i < LAUNCH_WAIT * 10; i++)); do
    if [ -e "$stage/started" ] || [ ! -d "$stage" ]; then return 0; fi
    sleep 0.1
  done
  return 1
}

start() {
  local stage script
  is_commit "$COMMIT" && is_commit "$FROM" && [ "$COMMIT" != "$FROM" ] || refuse changed
  [ "$(layout)" = source ] || refuse layout
  # Erst die Sperre, dann nachsehen: So räumen zwei gleichzeitige Aufträge einander nichts weg.
  exec 9< "$DIR"; flock -n 9 || refuse busy
  if just_started; then refuse busy; fi
  [ "$(running_commit)" = "$FROM" ] || refuse changed
  [ -w "$DIR" ] || refuse not-writable
  find "$DIR" -maxdepth 1 -type d -name '.app-update.*' -exec rm -rf {} + || true
  stage=$(mktemp -d "$DIR/.app-update.XXXXXXXXXX" 2>/dev/null) || refuse space
  # Ab hier gehören die Dateien root; geprüft wird, was danach auch benutzt wird.
  cp "$WORK/source.tar.gz" "$WORK/web.tar.gz" "$stage/" 2>/dev/null || give_up "$stage" space
  printf '%s  source.tar.gz\n%s  web.tar.gz\n' "$SOURCE_SHA" "$WEB_SHA" | (cd "$stage" && sha256sum -c - >/dev/null 2>&1) || give_up "$stage" package-invalid
  script=$(tar -xzOf "$stage/source.tar.gz" deploy/update-server.sh) || give_up "$stage" package-invalid
  { printf '%s\n' "$script" > "$stage/update-server.sh"; } 2>/dev/null || give_up "$stage" space
  bash -n "$stage/update-server.sh" || give_up "$stage" package-invalid
  { cat > "$stage/run.sh"; } 2>/dev/null <<'RUN' || give_up "$stage" space
: > "$1/started"
bash "$1/update-server.sh" update --dir "$2" --commit "$3" --source "$1/source.tar.gz" --web "$1/web.tar.gz"
rm -rf -- "$1"
RUN
  if [ -f "$DIR/.update-progress" ]; then cp -p "$DIR/.update-progress" "$stage/progress.before" 2>/dev/null || give_up "$stage" space; fi
  { echo "running start - $FROM $COMMIT $(date +%s) -" > "$stage/progress"; } 2>/dev/null && mv -f "$stage/progress" "$DIR/.update-progress" || give_up "$stage" space
  exec 9<&-
  launch "$stage" || { undo_progress "$stage"; give_up "$stage" not-started; }
  echo "BASED_STARTED"
}

case "$ACTION" in
  state) state ;;
  start) start ;;
  *) refuse failed ;;
esac
