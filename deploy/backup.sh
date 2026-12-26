#!/bin/sh
# BSD-75: tägliches Backup der Server-Datenbank (sqlite3 .backup ist auch bei laufendem Server konsistent).
# Dazu Echtzeit-Text und Dateien. Behält die Sicherungen der letzten 7 Tage (Dateien bleiben alle). Läuft im backup-Dienst von docker-compose.yml.
#
# Verschlüsselt (11. 12. 2026): Ist BASED_BACKUP_AGE_RECIPIENT gesetzt (öffentlicher age-Schlüssel, `age1…`), entsteht
# je Tag eine Datei `based-<tag>.tar.age` (Workspace, Echtzeit-Text, Mail, Kalender, Kontakte samt deren Schlüsseldateien) und
# jede Datei des Asset-Speichers als `<name>.age`. Auf dem Server liegt nur der öffentliche Schlüssel: Wer den Server
# oder das Backup-Volume hat, kann die Sicherungen nicht lesen; entschlüsseln kann nur, wer den privaten Schlüssel hat
# (`age -d -i key.txt based-<tag>.tar.age | tar -x`). Klartext entsteht nur kurz im Arbeitsspeicher (tmpfs /work).
# Unverschlüsselt fehlen Mail, Kalender und Kontakte mit Absicht: Zugänge und Schlüssel lägen sonst offen daneben.
# Zurückspielen: deploy/restore.sh.
# age: https://age-encryption.org (BSD-3-Clause), Alpine-Paket `age`.
set -u
umask 077
# Alpine ash can report errors from tar and find, not just the last pipeline command.
set -o pipefail
RECIPIENT=${BASED_BACKUP_AGE_RECIPIENT:-}
if [ "${BASED_REQUIRE_ENCRYPTED_BACKUP:-0}" = 1 ] && [ -z "$RECIPIENT" ]; then
  echo "backup: encrypted backups required but no age recipient configured" >&2
  exit 1
fi
pkgs="sqlite"
[ -n "$RECIPIENT" ] && pkgs="sqlite age tar"
# sqlite3 (und age) kommen per apk. Ohne Netz beim Start jede Minute neu versuchen, statt einen Tag lang nichts zu sichern.
until command -v sqlite3 >/dev/null 2>&1 && { [ -z "$RECIPIENT" ] || command -v age >/dev/null 2>&1; }; do
  apk add --no-cache $pkgs >/dev/null 2>&1 || { echo "backup: $pkgs not installed yet, trying again in 60 s" >&2; sleep 60; }
done
if [ -n "$RECIPIENT" ]; then
  case "$RECIPIENT" in
    age1*) echo "backup: encrypted with age" ;;
    *) echo "backup: BASED_BACKUP_AGE_RECIPIENT must be an age public key (age1…), not a private key. Stopping." >&2; exit 1 ;;
  esac
else
  echo "backup: not encrypted (set BASED_BACKUP_AGE_RECIPIENT to encrypt)" >&2
fi

# Workspace kopieren und die Kopie prüfen. Eine beschädigte Kopie zählt nicht als Sicherung: sonst verdrängte sie nach
# sieben Tagen den letzten guten Stand, ohne dass es jemand merkt.
workspace_copy() {
  sqlite3 -readonly /data/based.sqlite ".backup $1" || return 1
  [ "$(sqlite3 "$1" 'PRAGMA quick_check' 2>/dev/null)" = ok ] && return 0
  echo "backup: the workspace copy is damaged, keeping the earlier backups" >&2
  rm -f "$1"
  return 1
}

# Neue Dateien unverschlüsselt dazulegen. Erst unter anderem Namen: eine abgebrochene Kopie gälte sonst für immer als fertig.
plain_assets() {
  [ -d /data/based.assets ] || return 0
  find /data/based.assets -type f ! -path '*/partial/*' | while read -r src; do
    dst="/backup/based.assets/${src#/data/based.assets/}"
    [ -f "$dst" ] && [ "$(stat -c %s "$dst")" = "$(stat -c %s "$src")" ] && continue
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
    [ -f /data/based.collab.sqlite ] && { sqlite3 -readonly /data/based.collab.sqlite ".backup $work/based.collab.sqlite" || ok=1; }
    [ -f /data/based.mail.sqlite ] && { sqlite3 -readonly /data/based.mail.sqlite ".backup $work/based.mail.sqlite" || ok=1; }
    for f in based.caldav.json based.caldav.key based.contacts.json based.contacts.key based.mail.key based.connections.json based.connections.key based.github.json based.github.key based.signin.key; do
      if [ -f "/data/$f" ]; then cp "/data/$f" "$work/$f" || ok=1; fi
    done
    if [ -f "$work/based.caldav.json" ] && [ ! -s "$work/based.caldav.key" ]; then ok=1; fi
    if [ -f "$work/based.mail.sqlite" ] && [ ! -s "$work/based.mail.key" ]; then ok=1; fi
    if [ -f "$work/based.connections.json" ] && [ ! -s "$work/based.connections.key" ]; then ok=1; fi
    if [ $ok -eq 0 ] && tar -C /work -cf - "based-$day" | age -r "$RECIPIENT" -o "/backup/based-$day.tar.age.tmp"; then
      mv "/backup/based-$day.tar.age.tmp" "/backup/based-$day.tar.age" || ok=1
    else
      rm -f "/backup/based-$day.tar.age.tmp"; ok=1
    fi
  fi
  rm -rf "$work"
  return $ok
}

# Dateien heißen nach ihrem SHA-256 und ändern sich nie: nur neue verschlüsseln, vorhandene bleiben.
encrypted_assets() {
  [ -d /data/based.assets ] || return 0
  mkdir -p /backup/based.assets.age || return 1
  find /data/based.assets -type f ! -path '*/partial/*' | while read -r src; do
    rel=${src#/data/based.assets/}
    dst="/backup/based.assets.age/$rel.age"
    [ -f "$dst" ] && continue
    mkdir -p "$(dirname "$dst")" || exit 1
    age -r "$RECIPIENT" -o "$dst.tmp" "$src" && mv "$dst.tmp" "$dst" || { rm -f "$dst.tmp"; echo "asset backup failed" >&2; exit 1; }
  done
}

while true; do
  day=$(date +%F)
  wait=86400
  if [ -n "$RECIPIENT" ]; then
    if encrypted_day "$day" && encrypted_assets; then
      echo "backup ok $day (encrypted)"
    else
      echo "backup failed $day, trying again in 10 min" >&2
      wait=600
    fi
  elif workspace_copy "/backup/based-$day.sqlite.tmp" && mv "/backup/based-$day.sqlite.tmp" "/backup/based-$day.sqlite"; then
    echo "backup ok $day"
    # Echtzeit-Text (Y-Zustände) und Dateien gehören dazu. Dateien heißen nach ihrem SHA-256 und ändern sich nie:
    # neue kommen dazu, vorhandene bleiben (ohne angefangene Uploads).
    if [ -f /data/based.collab.sqlite ]; then
      sqlite3 -readonly /data/based.collab.sqlite ".backup /backup/collab-$day.sqlite" || { echo "backup of real-time text failed $day, trying again in 10 min" >&2; wait=600; }
    fi
    plain_assets || { echo "backup of files failed $day, trying again in 10 min" >&2; wait=600; }
  else
    # z. B. weil der Server die Datenbank noch nicht angelegt hat: bald wieder versuchen, nicht erst morgen
    echo "backup failed $day, trying again in 10 min" >&2
    wait=600
  fi
  # Never retire the previous recovery point after a failed run.
  if [ "$wait" = 600 ]; then sleep "$wait"; continue; fi
  # Ältere als 7 Tage entfernen (nur unsere eigenen Dateien im Backup-Ordner).
  for f in /backup/based-*.sqlite /backup/collab-*.sqlite /backup/based-*.tar.age; do
    [ -f "$f" ] || continue
    name=$(basename "$f"); name=${name%.tar.age}; name=${name%.sqlite}
    d=${name#based-}; d=${d#collab-}
    stamp=$(date -d "$d" +%s 2>/dev/null) || continue
    if [ "$stamp" -lt "$(( $(date +%s) - 7 * 86400 ))" ]; then rm "$f"; fi
  done
  sleep $wait
done
