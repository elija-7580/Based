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
#
# Der Schlüssel geht nur in den Arbeitsspeicher eines kurzlebigen Containers und bleibt nicht auf dem Server.
set -eu
cd "$(dirname "$0")"
DAY=${1:-}
KEY=${2:-}
IMAGE=alpine:3.20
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
case "$DAY" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) fail "the day looks like 2026-12-21" ;; esac
[ -z "$KEY" ] || [ -r "$KEY" ] || fail "cannot read the key file $KEY"

data=$(docker compose config --format json | sed -n 's/.*"name": *"\([^"]*based-data\)".*/\1/p' | head -1)
backup=$(docker compose config --format json | sed -n 's/.*"name": *"\([^"]*based-backup\)".*/\1/p' | head -1)
[ -n "$data" ] && [ -n "$backup" ] || fail "cannot find the volumes based-data and based-backup"

# Alles in einen neuen Ordner im Datenvolume auspacken und prüfen, erst danach den Server anhalten.
prepare='
set -eu
set -o pipefail
umask 077
day=$1; new=/data/.restore-$day; key=/run/key/key.txt
command -v sqlite3 >/dev/null 2>&1 || apk add --no-cache sqlite age tar >/dev/null || { echo "restore: cannot install sqlite and age (no network?)" >&2; exit 1; }
rm -rf "$new"; mkdir -p "$new"
if [ -f "/backup/based-$day.tar.age" ]; then
  cat > "$key"
  [ -s "$key" ] || { echo "restore: this backup is encrypted, add the private age key: ./restore.sh $day key.txt" >&2; rm -rf "$new"; exit 1; }
  age -d -i "$key" "/backup/based-$day.tar.age" | tar -x -C "$new" --strip-components=1 || { echo "restore: cannot decrypt, is this the right key?" >&2; rm -rf "$new"; exit 1; }
elif [ -f "/backup/based-$day.sqlite" ]; then
  cp "/backup/based-$day.sqlite" "$new/based.sqlite"
  [ ! -f "/backup/collab-$day.sqlite" ] || cp "/backup/collab-$day.sqlite" "$new/based.collab.sqlite"
else
  echo "restore: no backup for $day" >&2; rm -rf "$new"; exit 1
fi
[ -s "$new/based.sqlite" ] || { echo "restore: the backup holds no workspace, nothing was changed" >&2; rm -rf "$new"; exit 1; }
for f in "$new"/*.sqlite; do
  [ "$(sqlite3 "$f" "PRAGMA quick_check")" = ok ] || { echo "restore: $(basename "$f") is damaged, nothing was changed" >&2; rm -rf "$new"; exit 1; }
done
# Dateien heißen nach ihrem Inhalt: nur fehlende kommen dazu.
mkdir -p /data/based.assets
if [ -s "$key" ] && [ -d /backup/based.assets.age ]; then
  cd /backup/based.assets.age
  find . -type f -name "*.age" | while read -r f; do
    to=/data/based.assets/${f%.age}
    [ -f "$to" ] && continue
    mkdir -p "$(dirname "$to")"
    age -d -i "$key" -o "$to.tmp" "$f" && mv "$to.tmp" "$to" || { rm -f "$to.tmp"; exit 1; }
  done
elif [ -d /backup/based.assets ]; then
  cd /backup/based.assets
  find . -type f ! -name "*.tmp" | while read -r f; do
    to=/data/based.assets/$f
    [ -f "$to" ] && continue
    mkdir -p "$(dirname "$to")"
    cp "$f" "$to.tmp" && mv "$to.tmp" "$to" || { rm -f "$to.tmp"; exit 1; }
  done
fi
'
{ [ -z "$KEY" ] || cat "$KEY"; } | docker run --rm -i --tmpfs /run/key -v "$data:/data" -v "$backup:/backup:ro" "$IMAGE" /bin/sh -c "$prepare" restore "$DAY" \
  || fail "stopped, the server was not touched"

swap='
set -eu
umask 077
day=$1; stamp=$2; new=/data/.restore-$day; old=/data/before-restore-$stamp
mkdir "$old"
for f in "$new"/*; do
  name=$(basename "$f")
  for x in "" -wal -shm; do [ ! -e "/data/$name$x" ] || mv "/data/$name$x" "$old/"; done
done
# Echtzeit-Text gehört immer zum selben Stand wie der Workspace.
for x in "" -wal -shm; do [ ! -e "/data/based.collab.sqlite$x" ] || mv "/data/based.collab.sqlite$x" "$old/"; done
mv "$new"/* /data/
rmdir "$new"
owner=$(stat -c %u:%g /data)
chown "$owner" "$old" /data/based.*
chown -R "$owner" /data/based.assets
'
docker compose stop based
if ! docker run --rm -v "$data:/data" "$IMAGE" /bin/sh -c "$swap" restore "$DAY" "$(date +%Y%m%d-%H%M%S)"; then
  fail "could not swap the files. The previous state is in the volume $data under before-restore-…"
fi
docker compose start based
echo "Restored $DAY. The state from before is in the volume $data under before-restore-…; delete it once everything looks right."
echo "Each device now asks once before it syncs. Choose “Merge and sync” and it sends back what is newer than the backup."
