#!/bin/sh
# BSD-75: tägliches Backup der Server-Datenbank (sqlite3 .backup ist auch bei laufendem Server konsistent).
# Dazu Echtzeit-Text und Dateien. Behält die Sicherungen der letzten 7 Tage (Dateien bleiben alle). Läuft im backup-Dienst von docker-compose.yml.
#
# Verschlüsselt (11. 12. 2026): Ist BASED_BACKUP_AGE_RECIPIENT gesetzt (öffentlicher age-Schlüssel, `age1…`), entsteht
# je Tag eine Datei `based-<tag>.tar.age` (Workspace, Echtzeit-Text, Mail, Kalender, Kontakte samt deren Schlüsseldateien, eigene Python-Programme) und
# jede Datei des Asset-Speichers als `<name>.age`. Auf dem Server liegt nur der öffentliche Schlüssel: Wer den Server
# oder das Backup-Volume hat, kann die Sicherungen nicht lesen; entschlüsseln kann nur, wer den privaten Schlüssel hat
# (`age -d -i key.txt based-<tag>.tar.age | tar -x`). Klartext entsteht nur kurz im Arbeitsspeicher (tmpfs /work).
# Unverschlüsselt fehlen Mail, Kalender, Kontakte, Verbindungen und der Anmeldeschlüssel mit Absicht: Zugänge und Schlüssel lägen sonst offen daneben.
# Zurückspielen: deploy/restore.sh.
# age: https://age-encryption.org (BSD-3-Clause), Alpine-Paket `age`.
set -u
umask 077
# Alpine ash can report errors from tar and find, not just the last pipeline command.
set -o pipefail
RECIPIENT=${BASED_BACKUP_AGE_RECIPIENT:-}

# Stand für die App (Settings → Sync & server), in einem eigenen Volume, das der Server nur liest: `ok` mit Zeit und
# „checked“ (die Kopie des Workspace ist geprüft), `failed` mit Zeit und einem festen Wort. Nie Pfade oder Meldungen.
# Fehlt der Ordner (ältere docker-compose.yml), passiert nichts. Misslingt das Schreiben, gilt die Sicherung trotzdem.
report() {
  [ -d /status ] || return 0
  { echo "$(date +%s) $2" > "/status/$1.tmp" && chmod 644 "/status/$1.tmp" && mv "/status/$1.tmp" "/status/$1"; } 2>/dev/null \
    || echo "backup: status for the app not written" >&2
  return 0
}

if [ "${BASED_REQUIRE_ENCRYPTED_BACKUP:-0}" = 1 ] && [ -z "$RECIPIENT" ]; then
  echo "backup: encrypted backups required but no age recipient configured" >&2
  report failed setup
  exit 1
fi
pkgs="sqlite"
[ -n "$RECIPIENT" ] && pkgs="sqlite age tar"
# sqlite3 (und age) kommen per apk. Ohne Netz beim Start jede Minute neu versuchen, statt einen Tag lang nichts zu sichern.
until command -v sqlite3 >/dev/null 2>&1 && { [ -z "$RECIPIENT" ] || command -v age >/dev/null 2>&1; }; do
  apk add --no-cache $pkgs >/dev/null 2>&1 || { echo "backup: $pkgs not installed yet, trying again in 60 s" >&2; report failed setup; sleep 60; }
done
if [ -n "$RECIPIENT" ]; then
  case "$RECIPIENT" in
    age1*) echo "backup: encrypted with age" ;;
    *) echo "backup: BASED_BACKUP_AGE_RECIPIENT must be an age public key (age1…), not a private key. Stopping." >&2; report failed setup; exit 1 ;;
  esac
else
  echo "backup: not encrypted. Mail, calendar, contacts, connections and the sign-in key are NOT in these backups (set BASED_BACKUP_AGE_RECIPIENT to include them, encrypted)" >&2
fi

# Eine Datenbank kopieren und die Kopie prüfen: db_copy <quelle> <ziel>. Unter dem Zielnamen liegt nur Geprüftes,
# eine frühere gute Kopie desselben Tages bleibt bis dahin stehen.
# Hat gerade niemand die Datei offen, fehlt ihr -wal, und /data ist hier schreibgeschützt: SQLite kann sie dann nur als
# unveränderlich öffnen.
db_copy() {
  rm -f "$2.part"
  if err=$(sqlite3 -readonly "$1" ".backup $2.part" 2>&1) ||
    { [ ! -e "$1-wal" ] && err=$(sqlite3 -readonly "file:$1?immutable=1" ".backup $2.part" 2>&1); }; then
    if [ "$(sqlite3 "$2.part" 'PRAGMA quick_check' 2>/dev/null)" = ok ]; then mv "$2.part" "$2" && return 0; fi
    echo "backup: the copy of $(basename "$1") is damaged, keeping the earlier backups" >&2
  else
    echo "backup: cannot copy $(basename "$1"): $err" >&2
  fi
  rm -f "$2.part"
  return 1
}

# Eine beschädigte Kopie zählt nicht als Sicherung: sonst verdrängte sie nach sieben Tagen den letzten guten Stand,
# ohne dass es jemand merkt.
workspace_copy() {
  db_copy /data/based.sqlite "$1"
}

# Ältere als 7 Tage entfernen (nur unsere eigenen Dateien im Backup-Ordner). Die neuesten 7 bleiben immer: nach einer
# langen Pause oder einem Sprung der Uhr wäre sonst nur noch die Sicherung von heute da.
retire() {
  limit=$(( $(date +%s) - 7 * 86400 ))
  for kind in "based- .sqlite" "collab- .sqlite" "based- .tar.age"; do
    pre=${kind% *}; ext=${kind#* }
    ls -1r /backup/ 2>/dev/null | grep "^$pre[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]$ext\$" | tail -n +8 | while read -r name; do
      d=${name#"$pre"}; d=${d%"$ext"}
      stamp=$(date -d "$d" +%s 2>/dev/null) || continue
      if [ "$stamp" -lt "$limit" ]; then rm -f "/backup/$name"; fi
    done
  done
  # Dateien mit einem früheren Schlüssel: weg, sobald jede verschlüsselte Sicherung jünger ist als der Wechsel.
  oldest=$(ls -1 /backup/ 2>/dev/null | sed -n 's/^based-\([0-9-]*\)\.tar\.age$/\1/p' | sort | head -n 1)
  for old in /backup/based.assets.age-*; do
    [ -d "$old" ] && [ -n "$oldest" ] || continue
    changed=${old##*.age-}; changed=${changed%-*}
    [ "$oldest" != "$changed" ] && [ "$(printf '%s\n' "$changed" "$oldest" | sort | head -n 1)" = "$changed" ] && rm -rf "$old"
  done
  return 0
}

# Dateien heißen nach ihrem SHA-256: eine Quelle, die nicht zum Namen passt, ist beschädigt. Sie wird gemeldet und
# ausgelassen, statt eine gute Kopie zu ersetzen; die übrigen Dateien werden trotzdem gesichert.
asset_ok() {
  [ "$(sha256sum < "$1" 2>/dev/null | cut -d' ' -f1)" = "${1##*/}" ] && return 0
  [ ! -e "$1" ] || echo "backup: the file ${1##*/} is damaged on the server, not copied" >&2
  return 1
}

# Neue Dateien unverschlüsselt dazulegen. Erst unter anderem Namen: eine abgebrochene Kopie gälte sonst für immer als fertig.
plain_assets() {
  [ -d /data/based.assets ] || return 0
  find /data/based.assets -type f ! -path '*/partial/*' | while read -r src; do
    name=${src##*/}
    [ "${#name}" = 64 ] || continue
    dst="/backup/based.assets/${src#/data/based.assets/}"
    [ -f "$dst" ] && [ "$(stat -c %s "$dst")" = "$(stat -c %s "$src")" ] && continue
    asset_ok "$src" || continue
    mkdir -p "$(dirname "$dst")" || exit 1
    cp "$src" "$dst.tmp" && mv "$dst.tmp" "$dst" || { rm -f "$dst.tmp"; exit 1; }
  done
}

# Verschlüsselte Tagessicherung: alles in /work (tmpfs) sammeln, als ein tar verschlüsseln, Klartext sofort löschen.
encrypted_day() {
  day=$1
  work=/work/based-$day
  rm -rf "$work" && mkdir -p "$work" || return 1
  ok=0
  workspace_copy "$work/based.sqlite" || ok=1
  if [ $ok -eq 0 ]; then
    [ -f /data/based.collab.sqlite ] && { db_copy /data/based.collab.sqlite "$work/based.collab.sqlite" || ok=1; }
    [ -f /data/based.mail.sqlite ] && { db_copy /data/based.mail.sqlite "$work/based.mail.sqlite" || ok=1; }
    for f in based.caldav.json based.caldav.key based.contacts.json based.contacts.key based.mail.key based.connections.json based.connections.key based.github.json based.github.key based.signin.key; do
      if [ -f "/data/$f" ]; then cp "/data/$f" "$work/$f" || ok=1; fi
    done
    # Eigene Python-Programme (docs/agent-python.md); die übrigen Dateien dieses Ordners gelten nur für laufende Agenten.
    if [ -f /data/based.sqlite.python/programs.sqlite ]; then
      mkdir "$work/based.sqlite.python" && db_copy /data/based.sqlite.python/programs.sqlite "$work/based.sqlite.python/programs.sqlite" || ok=1
    fi
    if [ -f "$work/based.caldav.json" ] && [ ! -s "$work/based.caldav.key" ]; then ok=1; fi
    if [ -f "$work/based.mail.sqlite" ] && [ ! -s "$work/based.mail.key" ]; then ok=1; fi
    if [ -f "$work/based.connections.json" ] && [ ! -s "$work/based.connections.key" ]; then ok=1; fi
    # Sagt restore.sh, dass hier alles drin ist: Konten, die in dieser Sicherung fehlen, gab es damals nicht.
    : > "$work/based.backup-complete" || ok=1
    if [ $ok -eq 0 ] && tar -C /work -cf - "based-$day" | age -r "$RECIPIENT" -o "/backup/based-$day.tar.age.tmp"; then
      mv "/backup/based-$day.tar.age.tmp" "/backup/based-$day.tar.age" || ok=1
    else
      rm -f "/backup/based-$day.tar.age.tmp"; ok=1
    fi
  fi
  rm -rf "$work"
  return $ok
}

# Dateien heißen nach ihrem SHA-256 und ändern sich nie: nur neue verschlüsseln, vorhandene bleiben. Nach einem
# Wechsel des Schlüssels entsteht der Ordner neu; der alte bleibt, solange es Sicherungen mit dem alten Schlüssel gibt.
encrypted_assets() {
  [ -d /data/based.assets ] || return 0
  store=/backup/based.assets.age
  if [ -s "$store/.recipient" ] && [ "$(cat "$store/.recipient")" != "$RECIPIENT" ]; then
    echo "backup: new age recipient, encrypting all files again" >&2
    mv "$store" "$store-$(date +%F-%H%M%S)" || return 1
  fi
  mkdir -p "$store" && echo "$RECIPIENT" > "$store/.recipient" || return 1
  find /data/based.assets -type f ! -path '*/partial/*' | while read -r src; do
    rel=${src#/data/based.assets/}
    name=${src##*/}
    [ "${#name}" = 64 ] || continue
    dst="/backup/based.assets.age/$rel.age"
    # Verschlüsselt ist immer größer; eine kürzere Kopie ist unvollständig.
    [ -f "$dst" ] && [ "$(stat -c %s "$dst")" -gt "$(stat -c %s "$src")" ] && continue
    asset_ok "$src" || continue
    mkdir -p "$(dirname "$dst")" || exit 1
    age -r "$RECIPIENT" -o "$dst.tmp" "$src" && mv "$dst.tmp" "$dst" || { rm -f "$dst.tmp"; echo "asset backup failed" >&2; exit 1; }
  done
}

while true; do
  # Ein unterbrochenes Zurückspielen: im Datenordner liegen womöglich zwei Stände gemischt (restore.sh).
  if [ -e /data/.restoring ]; then
    echo "backup: a restore was interrupted, run ./restore.sh undo. Trying again in 10 min" >&2
    report failed workspace; sleep 600; continue
  fi
  # Reste eines abgebrochenen Laufs belegen sonst dauerhaft Platz.
  rm -f /backup/based-*.part /backup/collab-*.part /backup/based-*.tmp
  day=$(date +%F)
  wait=86400
  why=workspace
  if [ -n "$RECIPIENT" ]; then
    if encrypted_day "$day" && why=files && encrypted_assets; then
      echo "backup ok $day (encrypted)"
    else
      echo "backup failed $day, trying again in 10 min" >&2
      wait=600
    fi
  elif workspace_copy "/backup/based-$day.sqlite"; then
    echo "backup ok $day"
    # Echtzeit-Text (Y-Zustände) und Dateien gehören dazu. Dateien heißen nach ihrem SHA-256 und ändern sich nie:
    # neue kommen dazu, vorhandene bleiben (ohne angefangene Uploads).
    if [ -f /data/based.collab.sqlite ]; then
      db_copy /data/based.collab.sqlite "/backup/collab-$day.sqlite" || { echo "backup of real-time text failed $day, trying again in 10 min" >&2; wait=600; why=text; }
    fi
    plain_assets || { echo "backup of files failed $day, trying again in 10 min" >&2; wait=600; why=files; }
  else
    # z. B. weil der Server die Datenbank noch nicht angelegt hat: bald wieder versuchen, nicht erst morgen
    echo "backup failed $day, trying again in 10 min" >&2
    wait=600
  fi
  # Never retire the previous recovery point after a failed run.
  if [ "$wait" = 600 ]; then report failed "$why"; sleep "$wait"; continue; fi
  touch /backup/.last-ok
  report ok checked
  retire
  sleep $wait
done
