#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Tägliche Sicherung (backup.sh) zurückspielen: Workspace, Echtzeit-Text, Dateien und bei verschlüsselten Sicherungen
# auch Mail, Kalender und Kontakte. Der jetzige Stand wird vorher zur Seite gelegt, nicht gelöscht.
#
#   ./restore.sh                          zeigt, welche Tage da sind
#   ./restore.sh 2026-12-21               unverschlüsselte Sicherung
#   ./restore.sh 2026-12-21 key.txt       verschlüsselte Sicherung mit dem privaten age-Schlüssel
#   ./restore.sh /root/based-pre-update-… Sicherung von vor einem Update (update-server.sh; Dateien bleiben, wie sie sind)
#   ./restore.sh undo                     ein unterbrochenes Zurückspielen rückgängig machen
#
# Der Schlüssel geht nur in den Arbeitsspeicher eines kurzlebigen Containers und bleibt nicht auf dem Server.
set -eu
cd "$(dirname "$0")"
DAY=${1:-}
KEY=${2:-}
IMAGE=alpine:3.20
TRIES=${BASED_RESTORE_TRIES:-60}   # × 3 s warten, bis der Server antwortet
fail() { echo "restore: $*" >&2; exit 1; }

if [ -z "$DAY" ]; then
  echo "Backups (newest first). Restore one with: ./restore.sh <day> [age key file]"
  docker compose run --rm --no-deps -T --entrypoint /bin/sh backup -c '
    cd /backup
    for f in $(ls -r based-*.sqlite based-*.tar.age 2>/dev/null); do
      case "$f" in
        *.tar.age) d=${f#based-}; echo "  ${d%.tar.age}  encrypted" ;;
        *) d=${f#based-}; echo "  ${d%.sqlite}" ;;
      esac
    done'
  exit 0
fi
from=""
case "$DAY" in
  undo|[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;;
  /*) from=$DAY; [ -f "$from/based.sqlite" ] || fail "no workspace in $from" ;;
  *) fail "the day looks like 2026-12-21" ;;
esac
[ -z "$KEY" ] || [ -r "$KEY" ] || fail "cannot read the key file $KEY"

# Nur eines zur Zeit: update-server.sh und ein zweites Zurückspielen sperren denselben Ordner.
if command -v flock >/dev/null 2>&1; then
  exec 9< .
  flock -n 9 || fail "another restore or an update is running"
fi

data=$(docker compose config --format json | sed -n 's/.*"name": *"\([^"]*based-data\)".*/\1/p' | head -1)
backup=$(docker compose config --format json | sed -n 's/.*"name": *"\([^"]*based-backup\)".*/\1/p' | head -1)
[ -n "$data" ] && [ -n "$backup" ] || fail "cannot find the volumes based-data and based-backup"

# Solange /data/.restoring liegt, ist der Tausch der Dateien nicht fertig: Zeile 1 nennt den neuen und den alten Ordner,
# Zeile 2 die neuen Dateien. Daraus kommt der Stand von vorher vollständig zurück, auch nach einem Stromausfall und
# auch, wenn dieser Rückweg selbst unterbrochen wird. Der Server startet und sichert so lange nicht.
undo='
undo() {
  [ -f /data/.restoring ] || return 0
  { read -r new old; read -r names; } < /data/.restoring
  # Erst die schon eingesetzten neuen Dateien wieder heraus, dann die alten zurück.
  if [ -e "$old/.placing" ]; then
    for name in $names; do
      [ ! -e "/data/$name" ] || [ -e "$new/$name" ] || mv "/data/$name" "$new/"
    done
    sync; rm "$old/.placing"
  fi
  for f in "$old"/based.*; do [ ! -e "$f" ] || mv "$f" /data/; done
  sync
  rm -f /data/.restoring
  rm -rf "$new"
  [ ! -d "$old" ] || rmdir "$old"
}
'
# Der Backup-Dienst steht währenddessen still: Er soll keinen halben Stand sichern und die Sicherung nicht ersetzen.
stop() { docker compose stop -t 30 based && docker compose stop -t 1 backup; }
start() { docker compose start based; docker compose start backup || echo "restore: start the backup service yourself: docker compose up -d backup" >&2; }

if docker run --rm -v "$data:/data" "$IMAGE" /bin/sh -c '[ -e /data/.restoring ]'; then
  stop
  docker run --rm -v "$data:/data" "$IMAGE" /bin/sh -c "set -eu
$undo
undo" || fail "cannot undo the interrupted restore, the server is stopped. Free some space and run ./restore.sh undo"
  start
  echo "An earlier restore was interrupted. Everything is back as it was before it."
  [ "$DAY" != undo ] || exit 0
elif [ "$DAY" = undo ]; then
  # Vor dem ersten verschobenen Stück unterbrochen: nur Reste weg und den angehaltenen Server wieder starten.
  docker run --rm -v "$data:/data" "$IMAGE" /bin/sh -c 'rm -rf /data/.restore-* /data/.restoring.tmp; rmdir /data/before-restore-* 2>/dev/null || :'
  start
  echo "No interrupted restore. States from before a restore are in the volume $data under before-restore-…"
  exit 0
fi

# Alles in einen neuen Ordner im Datenvolume auspacken und prüfen, erst danach den Server anhalten.
stamp=$(date +%Y%m%d-%H%M%S)-$$
prepare='
set -eu
set -o pipefail
umask 077
day=$1; new=/data/.restore-$2; key=/run/key/key.txt
command -v sqlite3 >/dev/null 2>&1 || apk add --no-cache sqlite age tar >/dev/null || { echo "restore: cannot install sqlite and age (no network?)" >&2; exit 1; }
# Bricht es irgendwo ab (Platte voll, falscher Schlüssel), bleibt nichts Halbes liegen. Neue Ordner für Dateien gehören
# dem Server, der währenddessen weiterläuft und dort hineinschreibt.
done_with() {
  code=$?; trap - EXIT
  [ "$code" = 0 ] || rm -rf "$new"
  [ ! -d /data/based.assets ] || chown -R "$(stat -c %u:%g /data)" /data/based.assets
  exit "$code"
}
trap done_with EXIT
find /data -maxdepth 1 -name ".restore-*" -mmin +1440 -exec rm -rf {} +
mkdir "$new"
cat > "$key"
# Mit Schlüssel die verschlüsselte Sicherung des Tages, ohne die unverschlüsselte, falls es beide gibt.
if [ -d /from ]; then
  cp -R /from/based.* "$new/"
elif [ -f "/backup/based-$day.tar.age" ] && { [ -s "$key" ] || [ ! -f "/backup/based-$day.sqlite" ]; }; then
  [ -s "$key" ] || { echo "restore: this backup is encrypted, add the private age key: ./restore.sh $day key.txt" >&2; exit 1; }
  age -d -i "$key" "/backup/based-$day.tar.age" | tar -x -C "$new" --strip-components=1 || { echo "restore: cannot decrypt, is this the right key?" >&2; exit 1; }
elif [ -f "/backup/based-$day.sqlite" ]; then
  cp "/backup/based-$day.sqlite" "$new/based.sqlite"
  [ ! -f "/backup/collab-$day.sqlite" ] || cp "/backup/collab-$day.sqlite" "$new/based.collab.sqlite"
else
  echo "restore: no backup for $day" >&2; exit 1
fi
[ -s "$new/based.sqlite" ] || { echo "restore: the backup holds no workspace, nothing was changed" >&2; exit 1; }
for f in "$new"/*.sqlite "$new"/based.sqlite.python/*.sqlite; do
  [ -f "$f" ] || continue
  [ "$(sqlite3 "$f" "PRAGMA quick_check")" = ok ] || { echo "restore: $(basename "$f") is damaged, nothing was changed" >&2; exit 1; }
done
[ "$(sqlite3 "$new/based.sqlite" "SELECT count(*) > 0 FROM records" 2>/dev/null)" = 1 ] || { echo "restore: the backup holds no Based workspace, nothing was changed" >&2; exit 1; }
# Dateien heißen nach ihrem SHA-256: nur fehlende und beschädigte kommen dazu. Eine einzelne unlesbare Datei in der
# Sicherung hält den Rest nicht auf; am Ende steht, wie viele fehlen.
intact() { [ -f "$1" ] && [ "$(sha256sum < "$1" | cut -d" " -f1)" = "$2" ]; }
mkdir -p /data/based.assets
for dir in /backup/based.assets.age /backup/based.assets.age-* /backup/based.assets; do
  [ -d "$dir" ] || continue
  case "$dir" in *.assets) ;; *) [ -s "$key" ] || continue ;; esac
  find "$dir" -type f | while read -r f; do
    name=$(basename "$f" .age)
    [ "${#name}" = 64 ] || continue
    to=/data/based.assets/${name%"${name#??}"}/$name
    ! intact "$to" "$name" || continue
    mkdir -p "${to%/*}"
    case "$f" in
      *.age) err=$(age -d -i "$key" -o "$to.tmp" "$f" 2>&1) || : ;;
      *) err=$(cp "$f" "$to.tmp" 2>&1) || : ;;
    esac
    if intact "$to.tmp" "$name"; then mv "$to.tmp" "$to"; continue; fi
    rm -f "$to.tmp"
    case "$err" in *"o space left"*) echo "restore: the disk is full, nothing was changed" >&2; exit 1 ;; esac
    # In einem Ordner mit einem früheren Schlüssel ist das zu erwarten.
    case "$dir" in *.age-*) ;; *) echo "$name" >> "$new/.lost" ;; esac
  done
done
if [ -f "$new/.lost" ]; then
  sort -u "$new/.lost" | { n=0; while read -r name; do intact "/data/based.assets/${name%"${name#??}"}/$name" "$name" || n=$((n + 1)); done
    [ "$n" = 0 ] || echo "restore: $n files of the backup are damaged or need another key, they stay missing" >&2; }
  rm "$new/.lost"
fi
'
{ [ -z "$KEY" ] || cat "$KEY"; } | docker run --rm -i --tmpfs /run/key -v "$data:/data" -v "$backup:/backup:ro" ${from:+-v "$from:/from:ro"} "$IMAGE" /bin/sh -c "$prepare" restore "$DAY" "$stamp" \
  || fail "stopped, the server was not touched"

swap='
set -eu
umask 077
new=/data/.restore-$1; old=/data/before-restore-$1
[ ! -e /data/.restoring ] || exit 1
'"$undo"'
# Scheitert ein Schritt, kommt der Stand von vorher vollständig zurück (Ende 7): nie zwei Stände gemischt.
put_back() {
  code=$?; trap - EXIT
  [ "$code" != 0 ] || exit 0
  undo
  exit 7
}
trap put_back EXIT
# Echtzeit-Text gehört immer zum selben Stand wie der Workspace. Eine vollständige Sicherung kennt auch alle Konten:
# was darin fehlt, gab es an dem Tag nicht. Aus anderen Sicherungen fehlen sie mit Absicht, dann bleiben die jetzigen.
aside=based.collab.sqlite
if [ -e "$new/based.backup-complete" ]; then
  rm "$new/based.backup-complete"
  aside="$aside based.mail.sqlite based.caldav.json based.contacts.json based.connections.json based.github.json based.sqlite.python"
fi
names=$(cd "$new" && echo based.*)
mkdir "$old"
printf "%s\n" "$new $old" "$names" > /data/.restoring.tmp
sync; mv /data/.restoring.tmp /data/.restoring
for name in $names $aside; do
  for x in "" -wal -shm -journal; do [ ! -e "/data/$name$x" ] || mv "/data/$name$x" "$old/"; done
done
: > "$old/.placing"; sync
for name in $names; do mv "$new/$name" /data/; done
owner=$(stat -c %u:%g /data)
chown "$owner" "$old"
chown -R "$owner" /data/based.*
sync
rm /data/.restoring
rm -rf "$old/.placing" "$new"
'
# Ab hier nicht mehr abbrechen (Strg-C, Verbindung weg), bis der Server wieder startet.
trap '' INT HUP TERM
stop
code=0
docker run --rm -v "$data:/data" "$IMAGE" /bin/sh -c "$swap" restore "$stamp" || code=$?
if [ "$code" = 7 ]; then
  start
  fail "could not swap the files. Everything is back as it was and the server runs again"
elif [ "$code" != 0 ]; then
  fail "stopped while swapping the files, the server is stopped. Run ./restore.sh undo to get the state from before back"
fi
docker compose start based
trap - INT HUP TERM

# Erst fertig, wenn der Server mit den zurückgespielten Daten auch antwortet.
i=0
until [ "$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$(docker compose ps -q based)" 2>/dev/null)" = healthy ]; do
  i=$((i + 1))
  [ "$i" -lt "$TRIES" ] || fail "the backup of $DAY is in place, but the server does not answer (docker compose logs based). The state from before is in the volume $data under before-restore-…; or restore another day. The backup service waits until then (docker compose start backup)"
  sleep 3
done
docker compose start backup || echo "restore: start the backup service yourself: docker compose up -d backup" >&2
echo "Restored $DAY. The state from before is in the volume $data under before-restore-…; delete it once everything looks right."
echo "Each device now asks once before it syncs. Choose “Merge and sync” and it sends back what is newer than the backup."
