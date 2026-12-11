#!/bin/sh
# BSD-75: tägliches Backup der Server-Datenbank (sqlite3 .backup ist auch bei laufendem Server konsistent).
# Dazu Echtzeit-Text und Dateien. Behält die Sicherungen der letzten 7 Tage (Dateien bleiben alle). Läuft im backup-Dienst von docker-compose.yml.
set -u
# sqlite3 kommt per apk. Ohne Netz beim Start jede Minute neu versuchen, statt einen Tag lang nichts zu sichern.
until command -v sqlite3 >/dev/null 2>&1; do
  apk add --no-cache sqlite >/dev/null 2>&1 || { echo "backup: sqlite3 is not installed yet, trying again in 60 s" >&2; sleep 60; }
done
while true; do
  day=$(date +%F)
  wait=86400
  if sqlite3 -readonly /data/based.sqlite ".backup /backup/based-$day.sqlite"; then
    echo "backup ok $day"
    # Echtzeit-Text (Y-Zustände) und Dateien gehören dazu. Dateien heißen nach ihrem SHA-256 und ändern sich nie:
    # neue kommen dazu, vorhandene bleiben (ohne angefangene Uploads).
    if [ -f /data/based.collab.sqlite ]; then
      sqlite3 -readonly /data/based.collab.sqlite ".backup /backup/collab-$day.sqlite" || echo "backup of real-time text failed $day" >&2
    fi
    if [ -d /data/based.assets ]; then
      mkdir -p /backup/based.assets
      for d in /data/based.assets/*; do
        [ -e "$d" ] || continue
        [ "$(basename "$d")" = "partial" ] && continue
        cp -Rn "$d" /backup/based.assets/ 2>/dev/null || echo "backup of files failed $day" >&2
      done
    fi
  else
    # z. B. weil der Server die Datenbank noch nicht angelegt hat: bald wieder versuchen, nicht erst morgen
    echo "backup failed $day, trying again in 10 min" >&2
    wait=600
  fi
  # Ältere als 7 Tage entfernen (nur unsere eigenen Dateien im Backup-Ordner).
  for f in /backup/based-*.sqlite /backup/collab-*.sqlite; do
    [ -f "$f" ] || continue
    name=$(basename "$f" .sqlite)
    d=${name#based-}; d=${d#collab-}
    if [ "$(date -d "$d" +%s 2>/dev/null || echo 0)" -lt "$(( $(date +%s) - 7 * 86400 ))" ]; then rm "$f"; fi
  done
  sleep $wait
done
